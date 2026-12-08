import { useEffect, useRef, useState } from 'react'
import { doorForPath } from '../data/doorScene'
import BrandEmblem from './BrandEmblem'

// Full-screen brand motion.
// - LuxuryLoader: the opening intro, shown once on first load.
// - RouteDoors: a real-time 3D door transition between pages (three.js, see
//   doorStage.js). The door of the page being opened (doorForPath: the
//   product itself, or the list page's main door) covers the old page; the
//   next page mounts out of sight; then the door swings away on its hinges
//   and the camera walks through the doorway into the new page.

const brandSubtitle = (brand) => (brand === 'ESHIKLAR OLAMI' ? 'DOOR COLLECTION' : 'INTERIOR OBJECTS')
// Rasulov GI ('RGI') shows its logo; other brands are set in type.
const hasLogo = (brand) => brand === 'RGI'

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
      <div className="loader-mark">
        {hasLogo(brand) ? <BrandEmblem className="loader-emblem" /> : <span>{brand}</span>}
        <i />
        <small>{brandSubtitle(brand)}</small>
      </div>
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
  const veilRef = useRef(null)
  const irisRef = useRef(null)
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
          const stage = createDoorStage(canvasRef.current, hostRef.current, { flood: floodRef.current, veil: veilRef.current, iris: irisRef.current })
          stageRef.current = stage
          if (import.meta.env.DEV) window.__doorStage = { stage, doorForPath }
          idle = whenIdle(() => {
            if (cancelled) return
            setWarming(true)
            // A single and a two-leaf door: every shader the scene uses.
            stage.warm([doorForPath('/mahsulotlar'), doorForPath('/mahsulot/other-luvar-2')], () => {
              if (cancelled) return
              setWarming(false)
              setReady(true)
              // The main doors of the list pages are fetched now; products
              // when a link to them is pointed at (below).
              ;['/mahsulotlar', '/boshqa-eshiklar', '/aloqa'].forEach((path) => stage.preload(doorForPath(path)))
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

  // Fetch a product's door textures as soon as its link is pointed at,
  // touched or focused, so they are ready by the click.
  useEffect(() => {
    if (!ready) return undefined
    const onIntent = (event) => {
      const link = event.target.closest?.('a[href*="#/mahsulot/"]')
      if (!link) return
      const path = link.getAttribute('href').split('#')[1]?.split('?')[0]
      if (path) stageRef.current?.preload(doorForPath(path))
    }
    const options = { passive: true, capture: true }
    ;['pointerover', 'touchstart', 'focusin'].forEach((type) => document.addEventListener(type, onIntent, options))
    return () => ['pointerover', 'touchstart', 'focusin'].forEach((type) => document.removeEventListener(type, onIntent, options))
  }, [ready])

  useEffect(() => {
    if (!run) return
    const stage = stageRef.current
    if (ready && stage) {
      // A click while the last door is still fading out starts the new cover
      // from what still covers the page.
      const covering = Math.max(...[veilRef, floodRef].map((ref) => Number.parseFloat(ref.current.style.opacity) || 0))
      stage.start(scene, covering)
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
      {/* The canvas is shown at opacity 0 or 1 only, never over the page:
          the veil (a solid wall colour) covers the page first, then clears
          off the door; the iris keeps the corners covered a moment longer. */}
      <div ref={hostRef} className="door-fx__stage">
        <canvas ref={canvasRef} className="door-fx__canvas" />
        <div className="door-fx__vignette" />
        <div className="door-fx__grain" />
      </div>
      <div ref={veilRef} className="door-fx__veil" />
      <div ref={irisRef} className="door-fx__iris" />
      {/* Always laid out (transparent when idle) so its web font is rasterised
          ahead of time; first-time text raster stalled a frame. */}
      <div className="door-fx__brand">
        {hasLogo(brand) ? (
          <img className="door-fx__logo" src="/images/brand/rasulov-gi.svg" alt="" width="651" height="224" />
        ) : (
          <span className={brand.length > 4 ? 'is-long' : ''}>{brand}</span>
        )}
        <i />
        <small>{brandSubtitle(brand)}</small>
      </div>
      {/* The light beyond the door; above the brand so it covers it. */}
      <div ref={floodRef} className="door-fx__flood" />
    </div>
  )
}
