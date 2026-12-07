import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, Routes, Route, useLocation } from 'react-router-dom'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import { LuxuryLoader, RouteCurtain } from './components/LuxuryMotion'
import ProductsPage from './pages/ProductsPage'
import OtherDoorsPage from './pages/OtherDoorsPage'
import ProductDetail from './pages/ProductDetail'
import ContactPage from './pages/ContactPage'
import NotFound from './pages/NotFound'
import { otherDoors } from './data/products'

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

const isOtherDoorsPath = (pathname) => {
  const detailId = pathname.startsWith('/mahsulot/') ? pathname.split('/').pop() : ''
  return pathname === '/boshqa-eshiklar' || otherDoors.some((product) => product.id === detailId)
}

export default function App() {
  const location = useLocation()
  // The page on screen. It lags behind `location` while the curtain closes,
  // so the old page stays put until it is fully covered.
  const [displayLocation, setDisplayLocation] = useState(location)
  const [phase, setPhase] = useState('idle') // idle | cover | reveal
  const [intro, setIntro] = useState(() => (prefersReducedMotion() ? 'done' : 'show')) // show | exit | done
  const latestLocation = useRef(location)
  latestLocation.current = location

  useEffect(() => {
    if (location.key === displayLocation.key) return
    const samePage = location.pathname === displayLocation.pathname
    if (samePage || intro !== 'done' || prefersReducedMotion()) {
      // Filter / query changes and reduced-motion users swap instantly.
      setDisplayLocation(location)
      if (!samePage) window.scrollTo(0, 0)
      return
    }
    setPhase('cover')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location])

  const handleCovered = useCallback(() => {
    setDisplayLocation(latestLocation.current)
    window.scrollTo(0, 0)
    // Give the new page two frames to mount and paint behind the curtain.
    requestAnimationFrame(() => requestAnimationFrame(() => setPhase('reveal')))
  }, [])

  const handleRevealed = useCallback(() => setPhase('idle'), [])

  // Hold scroll-reveal animations while a curtain hides the page, so cards
  // animate in as the page is uncovered instead of out of sight.
  const covered = intro === 'show' || phase === 'cover'
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('is-curtained', covered)
  }, [covered])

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
            <Route path="*" element={<NotFound />} />
          </Routes>
        </div>
      </div>
      <Footer isOtherDoors={isOtherDoors} />
      <RouteCurtain brand={curtainBrand} phase={phase} onCovered={handleCovered} onRevealed={handleRevealed} />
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
