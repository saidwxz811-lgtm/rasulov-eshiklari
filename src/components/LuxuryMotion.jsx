// Full-screen brand curtains.
// - LuxuryLoader: the opening intro, shown once on first load.
// - RouteCurtain: covers the page, lets the next page mount out of sight,
//   then lifts away. Only `transform` and `opacity` animate, so the GPU
//   compositor runs the motion even while React renders the next page.

const brandSubtitle = (brand) => (brand === 'ESHIKLAR OLAMI' ? 'DOOR COLLECTION' : 'INTERIOR OBJECTS')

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

export function RouteCurtain({ brand = 'RGI', phase = 'idle', onCovered, onRevealed }) {
  return (
    <div
      className={`route-curtain is-${phase}`}
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.animationName === 'curtainCover') onCovered?.()
        if (event.animationName === 'curtainLift') onRevealed?.()
      }}
    >
      <div className="route-curtain__mark">
        <span className={brand.length > 4 ? 'is-long' : ''}>{brand}</span>
        <i />
        <small>{brandSubtitle(brand)}</small>
      </div>
    </div>
  )
}
