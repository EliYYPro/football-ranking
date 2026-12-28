// Load only for draw controls. Keep the compressed clips for subsequent replays.
const clips = new Map()
function load(name) {
  if (!clips.has(name)) {
    const request = fetch('/audio/draw-'+name+'.mp3')
      .then(response => {
        if (!response.ok) throw new Error('Draw sound unavailable')
        return response.arrayBuffer()
      })
      .catch(() => { clips.delete(name); return null })
    clips.set(name, request)
  }
  return clips.get(name)
}

const preference = 'football-draw-muted'
export function readDrawMute() {
  try { return localStorage.getItem(preference)==='yes' } catch { return false }
}

export function createDrawSound() {
  let context, source, cue
  let muted = readDrawMute()
  const decoded = new Map()

  function preload() {
    if (!muted) { load('roll'); load('crowd') }
  }

  // On mobile this must happen in the tap, before waiting for the saved draw.
  function unlock() {
    if (muted) return
    try {
      const Audio = window.AudioContext || window.webkitAudioContext
      if (!Audio) return
      if (!context) context = new Audio()
      if (context.state !== 'running') context.resume().catch(()=>{})
      preload()
    } catch { /* Keep the visual draw usable if the device disables audio. */ }
  }

  function stop() {
    if (source) { source.stop(); source.disconnect(); source = null }
  }

  async function start(current) {
    const ctx = context
    if (!ctx || muted || document.hidden) return
    try {
      const {name, duration, started} = current
      if (!decoded.has(name)) {
        const bytes = await load(name)
        if (!bytes || ctx !== context || current !== cue || muted) return
        const clip = await ctx.decodeAudioData(bytes.slice(0))
        if (ctx !== context) return
        decoded.set(name,clip)
      }
      // Never let a slow download or decode restart a previous phase.
      if (ctx !== context || cue !== current || muted || document.hidden || source) return
      const buffer = decoded.get(name)
      const rate = duration ? buffer.duration / duration : 1
      const offset = (performance.now()-started) / 1000 * rate
      if (offset >= buffer.duration) return
      const node = ctx.createBufferSource()
      node.buffer = buffer
      node.playbackRate.value = rate
      node.connect(ctx.destination)
      node.start(0,offset)
      source = node
    } catch { /* A missing clip must never interrupt the draw. */ }
  }

  function silence() {
    cue = null
    stop()
  }

  return {
    preload, unlock, silence,
    play(name,duration) {
      stop()
      cue = {name,duration,started:performance.now()}
      void start(cue)
    },
    mute(value,active) {
      muted = value
      try { localStorage.setItem(preference,value?'yes':'no') } catch {}
      if (muted) stop()
      else if (active) {
        unlock()
        if (cue) void start(cue)
      } else preload()
    },
    close() {
      silence()
      decoded.clear()
      context?.close().catch(()=>{})
      context = null
    }
  }
}
