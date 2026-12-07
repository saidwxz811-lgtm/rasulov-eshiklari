// Full-screen brand motion.
// - LuxuryLoader: the opening intro, shown once on first load.
// - RouteDoors: a 3D door transition between pages. A door closes over the
//   old page, the next page mounts out of sight, then the door opens onto it.
//   Four door styles rotate at random. Only `transform` and `opacity`
//   animate, so the GPU compositor runs the motion even while React renders.

const brandSubtitle = (brand) => (brand === 'ESHIKLAR OLAMI' ? 'DOOR COLLECTION' : 'INTERIOR OBJECTS')

// Durations (ms) for each phase. Keep in sync with the CSS in index.css.
export const DOOR_VARIANTS = {
  double: { cover: 760, reveal: 1080 },
  single: { cover: 800, reveal: 1050 },
  portal: { cover: 680, reveal: 1420 },
  pivot: { cover: 860, reveal: 1000 },
}

export function pickDoorVariant(previous) {
  const options = Object.keys(DOOR_VARIANTS).filter((name) => name !== previous)
  return options[Math.floor(Math.random() * options.length)]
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

function Leaf({ className = '', handle = 'right' }) {
  return (
    <div className={`dleaf ${className}`}>
      <i className="dleaf__panel is-top" />
      <i className="dleaf__panel is-bottom" />
      <span className={`dleaf__handle is-${handle}`} />
      <b className="dleaf__shade" />
    </div>
  )
}

function Brand({ brand }) {
  return (
    <div className="door-brand">
      <span className={brand.length > 4 ? 'is-long' : ''}>{brand}</span>
      <i />
      <small>{brandSubtitle(brand)}</small>
    </div>
  )
}

export function RouteDoors({ brand = 'RGI', phase = 'idle', variant = 'double' }) {
  return (
    <div className={`door-fx v-${variant} is-${phase}`} aria-hidden="true">
      {phase !== 'idle' && variant === 'double' && (
        <>
          <Leaf className="is-left" handle="right" />
          <Leaf className="is-right" handle="left" />
          <Brand brand={brand} />
        </>
      )}
      {phase !== 'idle' && variant === 'single' && (
        <>
          <Leaf className="is-single" handle="right" />
          <Brand brand={brand} />
        </>
      )}
      {phase !== 'idle' && variant === 'portal' && (
        <div className="portal">
          <i className="portal__wall is-top" />
          <i className="portal__wall is-bottom" />
          <i className="portal__wall is-left" />
          <i className="portal__wall is-right" />
          <div className="portal__frame">
            <Leaf className="is-portal" handle="right" />
          </div>
          <Brand brand={brand} />
        </div>
      )}
      {phase !== 'idle' && variant === 'pivot' && (
        <>
          {Array.from({ length: 7 }, (_, index) => (
            <i key={index} className="pivot-slat" style={{ '--i': index }} />
          ))}
          <Brand brand={brand} />
        </>
      )}
    </div>
  )
}
