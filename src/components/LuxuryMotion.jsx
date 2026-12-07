import { useEffect, useRef, useState } from 'react'

// Full-screen brand motion.
// - LuxuryLoader: the opening intro, shown once on first load.
// - RouteDoors: a real-time 3D door transition between pages (three.js, see
//   doorStage.js). A lit wall with one of the shop's own doors covers the old
//   page; the next page mounts out of sight; then the door opens and the
//   camera walks through the doorway into the new page.

const brandSubtitle = (brand) => (brand === 'ESHIKLAR OLAMI' ? 'DOOR COLLECTION' : 'INTERIOR OBJECTS')

// Door leaves cropped from the product photos (width / height ratio), which
// side the hinges are on (opposite the handle) and the colour of the edges.
const SINGLE_DOORS = [
  { src: '/images/door-fx/knyaz-oq.webp', ratio: 0.391, hinge: 'right', edge: '#efece6' },
  { src: '/images/door-fx/knyaz-orex.webp', ratio: 0.398, hinge: 'right', edge: '#6a4329' },
  { src: '/images/door-fx/classic.webp', ratio: 0.392, hinge: 'left', edge: '#efe6d4' },
  { src: '/images/door-fx/venera-orex.webp', ratio: 0.406, hinge: 'right', edge: '#6d4127' },
  { src: '/images/door-fx/model-102.webp', ratio: 0.409, hinge: 'right', edge: '#ecebe7' },
]
const DOUBLE_DOORS = [
  { src: '/images/door-fx/luvr-2.webp', ratio: 0.593, edge: '#eeebe3' },
  { src: '/images/door-fx/versailles-6.webp', ratio: 0.663, edge: '#e9ddc8' },
]
const ALL_DOORS = [...SINGLE_DOORS, ...DOUBLE_DOORS]

// The four door styles; each transition picks one at random.
const DOOR_STYLES = ['double', 'single', 'pivot', 'slide']

const randomItem = (items) => items[Math.floor(Math.random() * items.length)]

// Next door style (never the same twice in a row) plus a photo for it.
export function pickDoorScene(previous) {
  const variant = randomItem(DOOR_STYLES.filter((name) => name !== previous?.variant))
  const pool = variant === 'double' ? DOUBLE_DOORS : SINGLE_DOORS
  const choices = pool.filter((door) => door.src !== previous?.door?.src)
  return { variant, door: randomItem(choices.length ? choices : pool) }
}

export function LuxuryLoader({ brand = 'RGI', completed = false, onExited }) {
  return (
    <div
      className={`luxury-loader ${completed ? 'is-complete' : ''}`}
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && event.animationName === 'curtainLift') onExited?.()
      }}
    >
      <div className="loader-ring" />
      <div className="loader-mark"><span>{brand}</span><i /><small>{brandSubtitle(brand)}</small></div>
      <div className="loader-progress"><span /></div>
    </div>
  )
}

const whenIdle = (fn, timeout) =>
  'requestIdleCallback' in window
    ? window.requestIdleCallback(fn, { timeout })
    : window.setTimeout(fn, 200)
const cancelIdle = (id) =>
  'cancelIdleCallback' in window ? window.cancelIdleCallback(id) : window.clearTimeout(id)

// Full-screen door transition. `run` changes once per transition; `phase`
// (cover | hold | reveal | idle) drives the DOM layer and pointer blocking.
export function RouteDoors({ brand = 'RGI', phase = 'idle', scene, run = 0, enabled = false }) {
  const hostRef = useRef(null)
  const canvasRef = useRef(null)
  const floodRef = useRef(null)
  const stageRef = useRef(null)
  const [ready, setReady] = useState(false)
  const [runMode, setRunMode] = useState('flat')
  const [warming, setWarming] = useState(false)

  // three.js loads after the intro, in idle time, and is warmed up (shaders
  // compiled, textures uploaded) so even the first transition does not stall.
  useEffect(() => {
    if (!enabled) return undefined
    let cancelled = false
    let idle = whenIdle(() => {
      import('./doorStage.js')
        .then(({ createDoorStage }) => {
          if (cancelled) return
          const stage = createDoorStage(canvasRef.current, hostRef.current, floodRef.current, ALL_DOORS)
          stageRef.current = stage
          if (import.meta.env.DEV) window.__doorStage = { stage, doors: { single: SINGLE_DOORS, double: DOUBLE_DOORS } }
          idle = whenIdle(() => {
            if (cancelled) return
            setWarming(true)
            stage.warm({ double: DOUBLE_DOORS[0], single: SINGLE_DOORS[0] }, () => {
              if (cancelled) return
              setWarming(false)
              setReady(true)
            })
          }, 1500)
        })
        .catch(() => {}) // no WebGL: the flat fade is used
    }, 2000)
    return () => {
      cancelled = true
      cancelIdle(idle)
      stageRef.current?.dispose()
      stageRef.current = null
      setReady(false)
    }
  }, [enabled])

  useEffect(() => {
    if (!run) return
    const stage = stageRef.current
    if (ready && stage) {
      stage.start(scene, Number.parseFloat(hostRef.current.style.opacity) || 0)
      setRunMode('3d')
    } else {
      setRunMode('flat')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run])

  useEffect(() => {
    if (phase === 'idle') stageRef.current?.stop()
  }, [phase])

  // The canvas shows during a 3D run, or (invisibly) while warming up when idle.
  const show3d = phase === 'idle' ? warming : runMode === '3d'
  return (
    <div className={`door-fx is-${phase} is-${show3d ? '3d' : 'flat'}${warming && phase === 'idle' ? ' is-warming' : ''}`} aria-hidden="true" data-stage={ready ? 'ready' : 'loading'}>
      <div ref={hostRef} className="door-fx__stage">
        <canvas ref={canvasRef} className="door-fx__canvas" />
        <div className="door-fx__vignette" />
      </div>
      {/* Always laid out (transparent when idle) so its web font is rasterised
          ahead of time; first-time text raster stalled a frame. */}
      <div className="door-fx__brand">
        <span className={brand.length > 4 ? 'is-long' : ''}>{brand}</span>
        <i />
        <small>{brandSubtitle(brand)}</small>
      </div>
      {/* The light beyond the door; above the brand so it covers it. */}
      <div ref={floodRef} className="door-fx__flood" />
    </div>
  )
}
