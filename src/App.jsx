import { lazy, startTransition, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, Routes, Route, useLocation } from 'react-router-dom'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import { LuxuryLoader, RouteDoors } from './components/LuxuryMotion'
import { doorForPath } from './data/doorScene'
import { DOOR_TIMELINE } from './motion/tokens'
import StickyActionBar from './components/StickyActionBar'
import ProductsPage from './pages/ProductsPage'
import OtherDoorsPage from './pages/OtherDoorsPage'
import ProductDetail from './pages/ProductDetail'
import ContactPage from './pages/ContactPage'
import NotFound from './pages/NotFound'
import { otherDoors } from './data/products'

// Dev-only door transition workbench at #/__doorfx (not in production builds).
const DoorFxDebug = import.meta.env.DEV ? lazy(() => import('./dev/DoorFxDebug')) : null

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Router keys alone are not enough: entries reached by typing a hash or by
// back/forward without history state all share the key 'default'.
const entryId = (loc) => `${loc.key}|${loc.pathname}|${loc.search}`

const isOtherDoorsPath = (pathname) => {
  const detailId = pathname.startsWith('/mahsulot/') ? pathname.split('/').pop() : ''
  return pathname === '/boshqa-eshiklar' || otherDoors.some((product) => product.id === detailId)
}

// Timer marks for the DOM side of the door timeline.
const COVERED_AT = DOOR_TIMELINE.cover[1] // screen fully dark: swap the page
const FLOOD_AT = DOOR_TIMELINE.flood[0] // the light beyond fills the doorway
const REVEAL_AT = DOOR_TIMELINE.reveal[0] // overlay starts to fade
const DONE_AT = DOOR_TIMELINE.reveal[1]

export default function App() {
  const location = useLocation()
  // The page on screen. It lags behind `location` while the door covers the
  // screen, so the old page stays put until it is fully hidden.
  const [displayLocation, setDisplayLocation] = useState(location)
  const [phase, setPhase] = useState('idle') // idle | cover | hold | reveal
  const [scene, setScene] = useState(null) // the door shown: see doorForPath
  const [run, setRun] = useState(0) // one per door transition
  const [unpainted, setUnpainted] = useState(false) // see is-door-hold below
  const [intro, setIntro] = useState(() => (prefersReducedMotion() ? 'done' : 'show')) // show | exit | done
  const [announcement, setAnnouncement] = useState('')
  const latestLocation = useRef(location)
  latestLocation.current = location
  const pendingFocus = useRef(false)
  const firstPath = useRef(true)

  // Rendering the next page in a transition lets React split the work into
  // small slices, so the door animation never waits on a long task.
  const showPage = (loc) => startTransition(() => setDisplayLocation(loc))

  useEffect(() => {
    if (entryId(location) === entryId(displayLocation)) return
    const samePage = location.pathname === displayLocation.pathname
    if (samePage || intro !== 'done' || prefersReducedMotion()) {
      // Filters / query changes, the intro and reduced motion swap at once
      // (reduced motion gets a short CSS crossfade instead of the door).
      setDisplayLocation(location)
      return
    }
    if (phase === 'cover') return // still closing; the latest location is used once covered
    if (phase === 'hold') {
      showPage(location) // screen is covered: go straight to the newest target
      return
    }
    // idle, or a click while the last door is fading out: start a new door
    setScene(doorForPath(location.pathname))
    setRun((n) => n + 1)
    setPhase('cover')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, phase, intro])

  // Timers follow the shared timeline, so a missed frame or a background tab
  // can never strand the overlay.
  useEffect(() => {
    if (phase === 'idle') return undefined
    const steps = {
      cover: [COVERED_AT, () => {
        setUnpainted(true)
        showPage(latestLocation.current)
        setPhase('hold')
      }],
      hold: [REVEAL_AT - COVERED_AT, () => setPhase('reveal')],
      reveal: [DONE_AT - REVEAL_AT, () => setPhase('idle')],
    }
    const [delay, next] = steps[phase]
    const timer = window.setTimeout(next, delay)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, run])

  // New page: back to the top before it is painted (it is still covered),
  // and remember to move focus to its heading once it is visible.
  useLayoutEffect(() => {
    if (firstPath.current) {
      firstPath.current = false
      return
    }
    window.scrollTo(0, 0)
    pendingFocus.current = true
    // Decode the new page's first images while it is still covered, so they
    // are not decoded in the frame where the overlay fades.
    Array.from(document.querySelectorAll('.route-page img'))
      .slice(0, 8)
      .forEach((img) => img.decode?.().catch(() => {}))
  }, [displayLocation.pathname])

  useEffect(() => {
    if (!pendingFocus.current || phase === 'cover' || phase === 'hold') return
    pendingFocus.current = false
    const heading = document.querySelector('.route-page h1') || document.querySelector('.route-page h2')
    if (heading) {
      heading.setAttribute('tabindex', '-1')
      heading.focus({ preventScroll: true })
    }
    setAnnouncement((heading?.textContent || document.title).trim())
  }, [phase, displayLocation.pathname])

  // Hold entrance animations while the page is covered, so they play as it
  // is uncovered instead of out of sight.
  const covered = intro === 'show' || phase === 'cover' || phase === 'hold'
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('is-curtained', covered)
  }, [covered])
  // The page mounted under the door is not painted until the light floods
  // the doorway: its first raster then lands under the flood instead of in
  // the middle of the door's swing. Never past the hold phase.
  useEffect(() => {
    if (!unpainted) return undefined
    const timer = window.setTimeout(() => setUnpainted(false), FLOOD_AT - COVERED_AT)
    return () => window.clearTimeout(timer)
  }, [unpainted])
  const doorHold = unpainted && phase === 'hold'
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('is-door-hold', doorHold)
  }, [doorHold])

  useEffect(() => {
    if (intro !== 'show') return
    const timer = window.setTimeout(() => setIntro('exit'), 1150)
    return () => window.clearTimeout(timer)
  }, [intro])

  const isOtherDoors = isOtherDoorsPath(displayLocation.pathname)
  const curtainBrand = isOtherDoorsPath(location.pathname) ? 'ESHIKLAR OLAMI' : 'RGI'

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar isOtherDoors={isOtherDoors} />
      <div className="flex-1 pb-16 lg:pb-0">
        <div key={displayLocation.pathname} className="route-page">
          <Routes location={displayLocation}>
            <Route path="/" element={<Navigate to="/mahsulotlar" replace />} />
            <Route path="/boshqa-eshiklar" element={<OtherDoorsPage />} />
            <Route path="/mahsulotlar" element={<ProductsPage />} />
            <Route path="/mahsulot/:id" element={<ProductDetail />} />
            <Route path="/aloqa" element={<ContactPage />} />
            {DoorFxDebug && <Route path="/__doorfx" element={<Suspense fallback={null}><DoorFxDebug /></Suspense>} />}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </div>
      </div>
      <Footer isOtherDoors={isOtherDoors} />
      <StickyActionBar />
      <RouteDoors brand={curtainBrand} phase={phase} scene={scene} run={run} enabled={intro === 'done'} />
      <div className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>
      {intro !== 'done' && (
        <LuxuryLoader
          brand={isOtherDoors ? 'ESHIKLAR OLAMI' : 'RGI'}
          completed={intro === 'exit'}
          onExited={() => setIntro('done')}
        />
      )}
    </div>
  )
}
