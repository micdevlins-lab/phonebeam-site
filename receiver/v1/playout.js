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
      this.afterStall = now + (now - this.lastDip < 12 ? 18 : 5)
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
    // Never spend the last second of media trying to recover clock drift.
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
    const target = now < this.afterStall ? 1.6 : 0.95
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
if (typeof module !== 'undefined') module.exports = Playout
