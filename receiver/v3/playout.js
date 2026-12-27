'use strict'
// The playable buffer measures media already on this TV. It excludes network
// transit and capture time. Never use Cast's extrapolated position as latency.
class Playout {
  constructor() {
    this.reset()
  }
  reset() {
    this.canSeek = true
    this.lastSeek = -Infinity
    this.afterStall = -Infinity
    this.over = 0
    this.rate = 1
    this.waiting = false
    this.dips = 0
    this.stalls = 0
    this.stalledMs = 0
    this.previous = null
    this.frozen = 0
    this.frameGaps = 0
    this.frameAge = 0
    this.lastDip = -Infinity
    this.clock = []
    this.lost = 0
    this.seeks = 0
  }
  sample(video, now) {
    const t = video.currentTime
    const ranges = video.buffered
    let end = t
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= t && t <= ranges.end(i)) {
        end = ranges.end(i)
        break
      }
    }
    const ahead = Math.max(0, end - t)
    const running = !video.paused && !video.ended && !video.seeking && !video.error
    const waiting = running && t > 0 && video.readyState < 3
    const prev = this.previous
    const dt = prev ? now - prev.now : 0
    const continuous = running && prev && prev.running && dt > 0 && dt <= 0.75 && t >= prev.t
    const quality = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null
    const frames = quality ? quality.totalVideoFrames - quality.droppedVideoFrames : null
    // A readiness dip can occur while the playhead is moving. Count it
    // separately from a sustained stop, and ignore suspended timer intervals.
    if (waiting && !this.waiting) {
      this.dips++
      // On the BRAVIA most dips happen with 1-2 s buffered. Widening for
      // 5-18 s after each one pinned the target at 1.6 s and held the delay
      // without fewer dips. Ease off briefly, and widen for longer only
      // when media was actually short. Never cut a wider window short.
      const short = now - this.lastDip < 12 ? 18 : 5
      this.afterStall = Math.max(this.afterStall, now + (ahead < 0.75 ? short : 3))
      this.lastDip = now
    }
    const frozen = continuous && t > 0 && t === prev.t
    const frameGap = continuous && frames > 0 && frames === prev.frames
    if (frameGap && this.frameAge < 0.75 && this.frameAge + dt >= 0.75) this.frameGaps++
    this.frameAge = frameGap ? this.frameAge + dt : 0
    const wasFrozen = this.frozen
    this.frozen = frozen ? this.frozen + dt : 0
    if (this.frozen >= 0.75) {
      if (wasFrozen < 0.75) this.stalls++
      this.stalledMs += Math.round(1000 * (wasFrozen < 0.75 ? this.frozen : dt))
      this.afterStall = now + 20
    }
    // A small media buffer can coexist with a slow playhead. Track
    // progress locally even when the iOS sender is in the background.
    // Never trim below the steady reserve to recover clock drift.
    if (!continuous || t - prev.t > dt + 0.5 || this.frozen >= 0.75 || this.frameAge >= 0.75) {
      this.clock = []
      this.lost = 0
    }
    if (running && t > 0 && (!this.clock.length || now - this.clock[this.clock.length - 1].time >= 1)) {
      this.clock.push({time: now, offset: now - t})
      while (now - this.clock[0].time > 40) this.clock.shift()
      if (now - this.clock[0].time >= 15) {
        const offsets = this.clock.map(s => s.offset)
        this.lost = Math.max(0, Math.min(...offsets.slice(-3)) - Math.min(...offsets))
      }
    }
    this.previous = {now, t, running, frames}
    this.waiting = waiting
    const behind = this.lost >= 0.8 && now - this.lastDip >= 3 && this.frozen === 0
    // The BRAVIA stops for up to 2.9 s when a dip lands with under about 1 s
    // buffered, even while media keeps arriving. Delivery jitter takes up to
    // 0.35 s, so 0.95 was too close. See the 23 December run.
    const target = now < this.afterStall ? 1.6 : 1.35
    const active = running && video.readyState >= 3 && this.frozen < 0.75 && this.frameAge < 0.75
    this.over = active && ahead > target + 0.32 ? this.over + 1 : 0
    let seek = null
    if (this.canSeek && this.over >= 4 && ahead > target + 1.25 && now - this.lastSeek >= 10) {
      const to = end - target
      // No cross-gap jumps or seeks into ranges the player cannot address.
      for (let i = 0; i < video.seekable.length; i++) {
        if (video.seekable.start(i) <= to && to < video.seekable.end(i)) {
          seek = to
          this.lastSeek = now
          this.seeks++
          this.over = 0
          break
        }
      }
    }
    if (!active || seek !== null || ahead < target + 0.08) this.rate = 1
    else if (behind && ahead > target + 0.22) this.rate = 1.08
    else if (this.over >= 3) this.rate = ahead > target + 1 ? 1.08 : 1.04
    else if (this.rate > 1.04 && !behind && ahead < target + 1) this.rate = 1.04
    return {ahead, seek, rate: this.rate, stalls: this.stalls, seeks: this.seeks,
      dips: this.dips, stalledMs: this.stalledMs, frameGaps: this.frameGaps, targetMs: Math.round(target * 1000)}
  }
}
// Measurement only. The 250 ms sampler above can miss a short dip and cannot
// time one, so readiness events are recorded here and never steer playback.
class DipMeter {
  constructor() { this.reset() }
  reset() {
    this.count = 0
    this.open = null
    this.done = []
    this.lastRate = null
  }
  rateChanged(now) { this.lastRate = now }
  begin(now, rate, ahead) {
    if (this.open) return
    this.count++
    this.open = {now, entry: [this.lastRate === null ? -1 : Math.round(now - this.lastRate),
      Math.round(rate * 100), Math.round(ahead * 1000)]}
  }
  end(now) {
    if (!this.open) return
    this.done.push([Math.round(now - this.open.now), ...this.open.entry])
    // The total stays right if a burst overflows one report.
    if (this.done.length > 4) this.done.shift()
    this.open = null
  }
  cancel() { this.open = null }
  take() { return this.done.splice(0) }
}
// One row per minute, kept on the TV because nobody is listening while the phone
// is behind another app. Measurement only. Each row: minute, lowest and mean
// buffer ms, ms the picture is behind the time since the load, then what that
// minute added: stalls, dips, stalled ms, decoded frames, dropped frames, video KB.
Playout.History = class {
  constructor() { this.reset() }
  reset() {
    this.rows = []
    this.sent = 0
    this.minute = 0
    this.base = [0, 0, 0, 0, 0, 0]
    this.clear()
  }
  clear() { this.low = Infinity; this.sum = 0; this.count = 0; this.behind = 0; this.totals = this.base }
  sample(elapsed, position, step, seen) {
    const minute = Math.floor(elapsed / 60000)
    if (minute !== this.minute) {
      if (this.count) {
        this.rows.push([this.minute, this.low, this.sum / this.count, this.behind,
          ...this.totals.map((n, i) => n - this.base[i])].map(n => Math.max(0, Math.round(n) || 0)))
        // Three hours. The oldest goes first.
        if (this.rows.length > 180) { this.rows.shift(); this.sent = Math.max(0, this.sent - 1) }
      }
      this.base = this.totals
      this.minute = minute
      this.clear()
    }
    const ahead = step.ahead * 1000
    this.low = Math.min(this.low, ahead)
    this.sum += ahead
    this.count++
    this.behind = elapsed - position
    this.totals = [step.stalls, step.dips, step.stalledMs, seen.vf, seen.df, seen.vk].map(n => n || 0)
  }
  // A phone that has just joined has missed everything.
  joined() { this.sent = 0 }
  // The next message, small enough for the sender's 512 byte limit, or null.
  next(run) {
    if (this.sent >= this.rows.length) return null
    const message = {run, hist: []}
    while (this.sent < this.rows.length) {
      message.hist.push(this.rows[this.sent])
      if (JSON.stringify(message).length > 500) { message.hist.pop(); break }
      this.sent++
    }
    return message
  }
}
// Cast keeps every message until the phone has it, in order, and drops none. On
// the BRAVIA that queue has drained slower than one report every two seconds and
// grown to 318, 462 and 198 seconds. So keep at most one report on its way: write
// the next when the phone has replied, or after ten seconds without a reply. An
// older app never replies and gets one every two seconds, as before.
Playout.Pace = class {
  constructor() { this.replies = false; this.reset() }
  reset() { this.at = -Infinity; this.mark = -1; this.seen = true }
  due(now) { return now - this.at >= (this.seen || !this.replies ? 2 : 10) }
  sent(now, mark) { this.at = now; this.mark = mark; this.seen = false }
  reply(mark) {
    this.replies = true
    if (mark >= this.mark) this.seen = true
  }
}
if (typeof module !== 'undefined') { module.exports = Playout; module.exports.DipMeter = DipMeter }
