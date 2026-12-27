'use strict'
;(() => {
  // The hosted copy lives in a folder named for its version. See stage-host.py.
  const version = (/\/(v\d+)\/receiver\.js/.exec((document.currentScript || {}).src || '') || [])[1] || 'dev'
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
  // Cast closes a receiver after five minutes with nothing playing, even while
  // someone is still at Apple's Start Broadcast window. closeWhenAbandoned
  // replaces that and every other Cast idle limit with these, in minutes.
  options.disableIdleTimeout = true
  // The last three apply with no sender left to clear the TV: a mirror that has
  // ended, a live one frozen because the phone went away, and a live one paused. The phone
  // gives up after 30 seconds of silence, or 120 when the TV stops reading.
  const limits = {waiting: 30, alone: 5, stuck: 20, over: 0.25, frozen: 40 / 60, paused: 130 / 60}
  // Cast's HLS player waits for ten seconds of video by default, on every start
  // and after every stall. Six starts sooner and still rode out the phone's uneven
  // frames in the player lab, where two and four did not. Everything else, Low
  // delay above all, keeps the configuration Cast hands over.
  const hlsResumeSeconds = 6
  if (typeof player.setMediaPlaybackInfoHandler === 'function') {
    player.setMediaPlaybackInfoHandler((request, config) => {
      const media = (request && request.media) || {}
      if (config && media.streamType === 'LIVE' && isHLS(media.contentType)) {
        config.autoResumeDuration = hlsResumeSeconds
      }
      return config
    })
  }
  const isHLS = type => /mpegurl/i.test(type || '')
  // Standard HLS for the same broadcast, from the Low delay address. The phone
  // serves both under one secret. Null for anything else.
  function standardAddress(address) {
    return /^https?:\/\/[^?#]+\/live\.mp4$/.test(address || '') ? address.replace(/mp4$/, 'm3u8') : null
  }
  // A mirror this page moved to Standard keeps the Low delay address in what the
  // TV tells phones. PhoneBeam knows its own mirror, and may stop it, only by the
  // address it sent. The real one is filled in here, on the way to the player.
  const canRename = typeof player.setMediaUrlResolver === 'function'
  if (canRename) {
    player.setMediaUrlResolver(request => {
      const media = (request && request.media) || {}
      const address = media.contentUrl || media.contentId
      return (media.customData && media.customData.standby === 1 && isHLS(media.contentType) &&
        standardAddress(address)) || address
    })
  }
  const logic = new Playout()
  const dips = new DipMeter()
  const history = new Playout.History()
  let listeners = []
  const boot = [-1, -1, -1, -1]
  const chromium = Number((/Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1]) || undefined
  let current = null
  const pace = new Playout.Pace()
  let rateSupported = true
  let applied = 1
  let loadTime = 0
  let firstFrameMs = null
  let frameCallback = null
  let loads = 0
  let loadedAt = -Infinity
  let over = false
  let goodbyes = 0
  // The present Low delay load: starting it, and the way on if its file ends.
  const kickLimit = 5
  const kickSpacing = 1000
  let kick = newKick()
  let standby = null
  let rescue = null
  function newKick() {
    return {tries: 0, at: -Infinity, waiting: false, held: false, refused: 0, note: ''}
  }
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
    dips.reset()
    history.reset()
    boot.fill(-1)
    kick = newKick()
    standby = null
    pace.reset()
  }
  function idle() {
    clear()
    if (loads) over = true
    loadedAt = -Infinity
    cover.hidden = false
    caption.textContent = 'Ready to share'
  }
  player.setMessageInterceptor(cast.framework.messages.MessageType.LOAD, request => {
    loads++
    rescue = null
    clear()
    over = false
    loadedAt = performance.now()
    const media = request.media || {}
    const tag = media.customData || {}
    if (tag.phonebeam === 1 && typeof tag.run === 'string' && /^[A-F0-9-]{36}$/.test(tag.run)
        && media.streamType === 'LIVE' && media.contentType === 'video/mp4') current = tag.run
    if (current) {
      loadTime = performance.now()
      const address = media.contentUrl || media.contentId
      const standard = standardAddress(address)
      if (standard) standby = {address, standard, id: media.contentId, metadata: media.metadata, tag}
    }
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
  // Cast starts an MP4 only with the autoplay attribute, which waits until the
  // browser expects to play to the end without stopping. A live MP4 arrives no
  // faster than it plays, so a Chromecast (Chromium 90) can wait for ever.
  // Start the first play of a Low delay load as soon as there is a picture. A
  // refused start is tried again a few times. Nothing here acts once the picture
  // has played, after a pause or a stop, or on any other kind of load.
  function startPicture() {
    // Before loadstart the element still holds the load before this one.
    if (!current || boot[0] < 0 || boot[3] >= 0 || kick.held || kick.waiting || !video.autoplay ||
        !video.paused || video.ended || !(video.readyState >= 3)) return
    if (typeof player.getPlayerState === 'function' &&
        player.getPlayerState() === cast.framework.messages.PlayerState.PAUSED) {
      if (!kick.tries) kick.note = 'autoplay-kick skipped:paused'
      return
    }
    const now = performance.now()
    if (kick.tries >= kickLimit || now - kick.at < kickSpacing) return
    const mine = kick
    mine.tries++
    mine.at = now
    mine.waiting = true
    if (!mine.refused) mine.note = 'autoplay-kick waiting'
    const refused = error => {
      const name = String((error && error.name) || '')
      mine.waiting = false
      mine.refused++
      mine.note = 'autoplay-kick rejected:' + (/^[A-Za-z]{1,24}$/.test(name) ? name : 'Error')
    }
    let started
    try { started = video.play() } catch (error) { return refused(error) }
    Promise.resolve(started).then(() => {
      mine.waiting = false
      mine.note = 'autoplay-kick ok' + (mine.refused ? ' after ' + mine.refused + mine.note.slice(13) : '')
    }, refused)
  }
  for (const name of ['canplay', 'canplaythrough', 'progress']) video.addEventListener(name, startPicture)
  player.setMessageInterceptor(cast.framework.messages.MessageType.PAUSE, request => {
    kick.held = true
    return request
  })
  // The phone ends the MP4 properly in two cases: the broadcast is over, or its
  // encoder had to start again and an MP4 cannot carry the change. PhoneBeam may
  // be suspended, so ask the broadcast itself. HEAD does not move it to Standard.
  // An answer means it is still running: play Standard. None: stay clear.
  async function carryOn(from) {
    const mine = rescue = {}
    const abort = new AbortController()
    const limit = setTimeout(() => abort.abort(), 4000)
    try {
      const answer = await fetch(from.standard, {method: 'HEAD', cache: 'no-store', signal: abort.signal})
      if (!answer.ok || rescue !== mine) return
      const messages = cast.framework.messages
      const media = new messages.MediaInformation()
      media.contentId = canRename ? from.id : from.standard
      media.contentUrl = canRename ? from.address : from.standard
      media.contentType = 'application/vnd.apple.mpegurl'
      media.streamType = 'LIVE'
      // As the app sends them for Standard. See CastController.mirrorMedia.
      media.hlsSegmentFormat = 'aac'
      media.hlsVideoSegmentFormat = 'mpeg2_ts'
      media.metadata = from.metadata
      media.customData = {...from.tag, standby: 1}
      const request = new messages.LoadRequestData()
      request.media = media
      request.autoplay = true
      await player.load(request)
    } catch (_) { /* The broadcast is over. The TV is already clear. */ } finally {
      clearTimeout(limit)
      if (rescue === mine) rescue = null
    }
  }
  video.addEventListener('ended', () => {
    const from = current && standby
    idle()
    if (from) carryOn(from)
  })
  player.setMessageInterceptor(cast.framework.messages.MessageType.STOP, request => {
    rescue = null
    idle()
    return request
  })
  video.addEventListener('error', () => {
    idle()
    caption.textContent = 'Playback interrupted. Reconnect from PhoneBeam.'
  })
  // Startup steps in ms since the load request, first occurrence only.
  ;['loadstart', 'loadedmetadata', 'canplay', 'playing'].forEach((name, i) => video.addEventListener(name, () => {
    if (current && boot[i] < 0 && (!i || boot[0] >= 0)) boot[i] = Math.round(performance.now() - loadTime)
  }))
  function mediaAhead() {
    const t = video.currentTime
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= t && t <= video.buffered.end(i)) return video.buffered.end(i) - t
    }
    return 0
  }
  video.addEventListener('waiting', () => {
    if (current && boot[3] >= 0 && video.currentTime > 0 && !video.paused && !video.seeking && !video.ended) {
      dips.begin(performance.now(), video.playbackRate, mediaAhead())
    }
  })
  video.addEventListener('playing', () => dips.end(performance.now()))
  for (const name of ['pause', 'seeking', 'emptied']) video.addEventListener(name, () => dips.cancel())
  function counters() {
    const quality = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null
    const kb = n => Number.isFinite(n) ? Math.round(n / 1024) : undefined
    return {vf: Number.isFinite(video.webkitDecodedFrameCount) ? video.webkitDecodedFrameCount : quality?.totalVideoFrames,
      df: quality?.droppedVideoFrames, vk: kb(video.webkitVideoDecodedByteCount), ak: kb(video.webkitAudioDecodedByteCount)}
  }
  let activeAt = performance.now()
  let activeKey = ''
  // Playing media, a new load or stop, and a sender joining or leaving are activity.
  function closeWhenAbandoned(media) {
    const now = performance.now()
    const senders = context.getSenders().length
    const key = [senders, loads, Boolean(media), video.currentTime].join()
    if (key !== activeKey) {
      activeKey = key
      activeAt = now
    }
    const limit = senders ? (media ? limits.stuck : limits.waiting)
      : !media ? (over ? limits.over : limits.alone)
        : media.streamType !== 'LIVE' ? limits.stuck
          : video.paused ? limits.paused : limits.frozen
    if (now - activeAt < limit * 60000) return
    activeAt = now
    context.stop()
  }
  // The picture comes straight from the phone's broadcast, not through a sender.
  // iOS suspends PhoneBeam behind other apps, which leaves no sender at all. Cast
  // then closes this page when any other sender, such as a home app that looked
  // at the TV, says goodbye. Stay while there is a picture. closeWhenAbandoned
  // still closes a TV whose picture has ended or stuck. Google's reference does
  // not list this method, so carry on without it if it ever goes.
  function live() {
    if (!player.getMediaInformation()) return false
    return typeof player.getPlayerState !== 'function' || player.getPlayerState() !== cast.framework.messages.PlayerState.IDLE
  }
  function lastSenderLeft() {
    if (live() || rescue || performance.now() - loadedAt < 30000) goodbyes++
    else context.stop()
  }
  if (typeof context.setLastSenderDisconnectedHandler === 'function') {
    context.setLastSenderDisconnectedHandler(lastSenderLeft)
  }
  if (typeof context.addCustomMessageListener === 'function') {
    context.addCustomMessageListener(ns, event => {
      let reply = event && event.data
      if (typeof reply === 'string') { try { reply = JSON.parse(reply) } catch (_) { return } }
      if (reply && current && reply.run === current && Number.isFinite(reply.seen)) pace.reply(reply.seen)
    })
  }
  setInterval(() => {
    const media = player.getMediaInformation()
    closeWhenAbandoned(live() ? media : null)
    if (!media) {
      if (cover.hidden && video.paused) idle()
      return
    }
    if (!current || !media.customData || media.customData.run !== current) return
    // A browser with enough in hand may send no more events to try again on.
    startPicture()
    const now = performance.now() / 1000
    const step = logic.sample(video, now)
    const seen = counters()
    history.sample(now * 1000 - loadTime, video.currentTime * 1000, step, seen)
    const senders = context.getSenders().map(s => (s && s.id) || s)
    if (senders.some(id => !listeners.includes(id))) {
      history.joined()
      pace.reset()
    }
    listeners = senders
    // Some receivers expose ranges or rates they reject. Keep measuring
    // the same run and disable only the rejected operation until the next load.
    if (rateSupported && Math.abs(video.playbackRate - step.rate) > 0.001) {
      try {
        video.playbackRate = step.rate
        applied = step.rate
        dips.rateChanged(performance.now())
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
    // Nothing is written to an empty room: it would only wait in Cast's queue.
    if (senders.length && pace.due(now)) {
      const elapsedMs = Math.round(now * 1000 - loadTime)
      pace.sent(now, elapsedMs)
      const report = {run: current, elapsedMs, ack: 1,
        lostMs: Math.round(logic.lost * 1000), aheadMs: Math.round(step.ahead * 1000),
        dips: step.dips, stalledMs: step.stalledMs, frameGaps: step.frameGaps,
        firstFrameMs, targetMs: step.targetMs, rate: video.playbackRate, stalls: step.stalls, seeks: step.seeks,
        positionMs: Math.round(video.currentTime * 1000),
        waits: dips.count, ...seen, cr: chromium, pv: version, boot, wall: Date.now()}
      if (goodbyes) report.byes = goodbyes
      if (kick.note) report.start = kick.note
      const recent = dips.take()
      if (recent.length) report.dipLog = recent
      // The sender rejects anything over 512 bytes. Lose detail, not the report.
      while (report.dipLog && JSON.stringify(report).length > 500) {
        report.dipLog.shift()
        if (!report.dipLog.length) delete report.dipLog
      }
      if (report.start && JSON.stringify(report).length > 500) delete report.start
      try { context.sendCustomMessage(ns, undefined, report) } catch (_) {}
      // One extra message at most every two seconds, and only once a minute
      // after a phone has caught up.
      const past = history.next(current)
      if (past) { try { context.sendCustomMessage(ns, undefined, past) } catch (_) {} }
    }
  }, 250)
  context.start(options)
})()
