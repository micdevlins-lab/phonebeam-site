'use strict'
;(() => {
  const video = document.querySelector('video')
  const cover = document.querySelector('main')
  const caption = document.querySelector('p')
  if (!window.cast || !cast.framework) {
    caption.textContent = 'Connect from PhoneBeam on a Cast device'
    return
  }
  const context = cast.framework.CastReceiverContext.getInstance()
  const player = context.getPlayerManager()
  const ns = 'urn:x-cast:au.com.theapexai.phonebeam.timing'
  const options = new cast.framework.CastReceiverOptions()
  options.customNamespaces = {[ns]: cast.framework.system.MessageType.JSON}
  const logic = new Playout()
  let current = null
  let lastReport = -Infinity
  let rateSupported = true
  let applied = 1
  let loadTime = 0
  let firstFrameMs = null
  let frameCallback = null
  function clear() {
    if (current && applied !== 1 && Math.abs(video.playbackRate - applied) < 0.001) {
      try { video.playbackRate = 1 } catch (_) { /* CAF owns the next load. */ }
    }
    if (frameCallback !== null) video.cancelVideoFrameCallback(frameCallback)
    frameCallback = null
    firstFrameMs = null
    current = null
    applied = 1
    rateSupported = true
    logic.reset()
    lastReport = -Infinity
  }
  function idle() {
    clear()
    cover.hidden = false
    caption.textContent = 'Ready to share'
  }
  player.setMessageInterceptor(cast.framework.messages.MessageType.LOAD, request => {
    clear()
    const media = request.media || {}
    const tag = media.customData || {}
    if (tag.phonebeam === 1 && typeof tag.run === 'string' && /^[A-F0-9-]{36}$/.test(tag.run)
        && media.streamType === 'LIVE' && media.contentType === 'video/mp4') current = tag.run
    if (current) loadTime = performance.now()
    cover.hidden = false
    caption.textContent = 'Getting your picture ready…'
    return request
  })
  player.addEventListener(cast.framework.events.EventType.MEDIA_FINISHED, () => {
    if (!player.getMediaInformation() || video.ended) idle()
  })
  video.addEventListener('playing', () => {
    cover.hidden = true
    if (!current || firstFrameMs !== null || frameCallback !== null ||
        !video.requestVideoFrameCallback || !video.cancelVideoFrameCallback) return
    const run = current
    frameCallback = video.requestVideoFrameCallback(() => {
      if (run !== current) return
      frameCallback = null
      firstFrameMs = Math.round(performance.now() - loadTime)
    })
  })
  video.addEventListener('ended', idle)
  player.setMessageInterceptor(cast.framework.messages.MessageType.STOP, request => {
    idle()
    return request
  })
  video.addEventListener('error', () => {
    idle()
    caption.textContent = 'Playback interrupted. Reconnect from PhoneBeam.'
  })
  setInterval(() => {
    const media = player.getMediaInformation()
    if (!media) {
      if (cover.hidden && video.paused) idle()
      return
    }
    if (!current || !media.customData || media.customData.run !== current) return
    const now = performance.now() / 1000
    const step = logic.sample(video, now)
    // Some receivers expose ranges or rates they reject. Keep measuring
    // the same run and disable only the rejected operation until the next load.
    if (rateSupported && Math.abs(video.playbackRate - step.rate) > 0.001) {
      try {
        video.playbackRate = step.rate
        applied = step.rate
      } catch (_) { rateSupported = false }
    }
    if (step.seek !== null) {
      try { video.currentTime = step.seek }
      catch (_) {
        logic.canSeek = false
        logic.seeks--
        step.seeks = logic.seeks
      }
    }
    if (now - lastReport >= 2) {
      lastReport = now
      const report = {run: current, elapsedMs: Math.round(now * 1000 - loadTime),
        lostMs: Math.round(logic.lost * 1000), aheadMs: Math.round(step.ahead * 1000),
        dips: step.dips, stalledMs: step.stalledMs, frameGaps: step.frameGaps,
        firstFrameMs, targetMs: step.targetMs, rate: video.playbackRate, stalls: step.stalls, seeks: step.seeks,
        positionMs: Math.round(video.currentTime * 1000)}
      try { context.sendCustomMessage(ns, undefined, report) } catch (_) {}
    }
  }, 250)
  context.start(options)
})()
