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

// Durations (ms) for each phase; the 3D stage stretches its timeline to fit.
export const DOOR_VARIANTS = {
  double: { cover: 820, reveal: 1650 },
  single: { cover: 780, reveal: 1600 },
  pivot: { cover: 860, reveal: 1650 },
  slide: { cover: 820, reveal: 1600 },
}

const randomItem = (items) => items[Math.floor(Math.random() * items.length)]

// Next door style (never the same twice in a row) plus a photo for it.
export function pickDoorScene(previous) {
  const variant = randomItem(Object.keys(DOOR_VARIANTS).filter((name) => name !== previous?.variant))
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

export function RouteDoors({ brand = 'RGI', phase = 'idle', scene }) {
  const hostRef = useRef(null)
  const canvasRef = useRef(null)
  const stageRef = useRef(null)
  const [ready, setReady] = useState(false)

  // three.js loads after the intro, so it never slows the first paint.
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      import('./doorStage.js')
        .then(({ createDoorStage }) => {
          if (cancelled) return
          const stage = createDoorStage(canvasRef.current, hostRef.current, ALL_DOORS)
          stageRef.current = stage
          if (import.meta.env.DEV) window.__doorStage = { stage, doors: { single: SINGLE_DOORS, double: DOUBLE_DOORS } }
          window.setTimeout(() => {
            if (cancelled) return
            stage.warm(DOUBLE_DOORS[0])
            setReady(true)
          }, 400)
        })
        .catch(() => {}) // no WebGL: the flat fade below is used instead
    }, 2000)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      stageRef.current?.dispose()
      stageRef.current = null
    }
  }, [])

  const variant = scene?.variant ?? 'single'
  useEffect(() => {
    const stage = stageRef.current
    if (!ready || !stage) return
    if (phase === 'idle') stage.stop()
    else stage.play(phase, scene, DOOR_VARIANTS[variant][phase])
  }, [phase, scene, ready, variant])

  return (
    <div className={`door-fx is-${phase} ${ready ? 'is-3d' : 'is-flat'}`} aria-hidden="true">
      <div ref={hostRef} className="door-fx__stage">
        <canvas ref={canvasRef} className="door-fx__canvas" />
      </div>
      {phase !== 'idle' && (
        <div className="door-fx__brand">
          <span className={brand.length > 4 ? 'is-long' : ''}>{brand}</span>
          <small>{brandSubtitle(brand)}</small>
        </div>
      )}
    </div>
  )
}
