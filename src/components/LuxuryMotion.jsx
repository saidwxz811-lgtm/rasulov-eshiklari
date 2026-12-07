// Full-screen brand motion.
// - LuxuryLoader: the opening intro, shown once on first load.
// - RouteDoors: a 3D door transition between pages, built from photos of the
//   shop's own doors. A dark, softly lit wall with a real door in it covers
//   the old page; the next page mounts out of sight behind the door; then the
//   door opens and the camera walks through the doorway into the new page.
//   Only `transform` and `opacity` animate, so the GPU compositor runs the
//   motion even while React renders.

const brandSubtitle = (brand) => (brand === 'ESHIKLAR OLAMI' ? 'DOOR COLLECTION' : 'INTERIOR OBJECTS')

// Door leaves cropped from the product photos (width / height ratio).
const SINGLE_DOORS = [
  { src: '/images/door-fx/knyaz-oq.webp', ratio: 0.391 },
  { src: '/images/door-fx/knyaz-orex.webp', ratio: 0.398 },
  { src: '/images/door-fx/classic.webp', ratio: 0.392 },
  { src: '/images/door-fx/venera-orex.webp', ratio: 0.406 },
  { src: '/images/door-fx/model-102.webp', ratio: 0.409 },
]
const DOUBLE_DOORS = [
  { src: '/images/door-fx/luvr-2.webp', ratio: 0.593 },
  { src: '/images/door-fx/versailles-6.webp', ratio: 0.663 },
]

// Durations (ms) for each phase. Keep in sync with the CSS in index.css.
export const DOOR_VARIANTS = {
  double: { cover: 720, reveal: 1400 },
  single: { cover: 700, reveal: 1400 },
  pivot: { cover: 760, reveal: 1450 },
  slide: { cover: 720, reveal: 1400 },
}

const randomItem = (items) => items[Math.floor(Math.random() * items.length)]

// Next door style (never the same twice in a row) plus a photo for it.
export function pickDoorScene(previous) {
  const variant = randomItem(Object.keys(DOOR_VARIANTS).filter((name) => name !== previous?.variant))
  const pool = variant === 'double' ? DOUBLE_DOORS : SINGLE_DOORS
  const choices = pool.filter((door) => door.src !== previous?.door?.src)
  return { variant, door: randomItem(choices.length ? choices : pool) }
}

// Warm the browser cache so the first transition never shows an empty frame.
export function preloadDoorPhotos() {
  ;[...SINGLE_DOORS, ...DOUBLE_DOORS].forEach(({ src }) => {
    const image = new Image()
    image.decoding = 'async'
    image.src = src
  })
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

function DoorLeaves({ variant }) {
  if (variant === 'double') {
    return (
      <>
        <div className="door-leaf is-left"><b className="door-leaf__shade" /></div>
        <div className="door-leaf is-right"><b className="door-leaf__shade" /></div>
      </>
    )
  }
  if (variant === 'pivot') {
    return Array.from({ length: 5 }, (_, index) => (
      <div key={index} className="door-leaf is-slat" style={{ '--i': index }}><b className="door-leaf__shade" /></div>
    ))
  }
  return <div className="door-leaf is-whole"><b className="door-leaf__shade" /></div>
}

export function RouteDoors({ brand = 'RGI', phase = 'idle', scene }) {
  const variant = scene?.variant ?? 'single'
  const door = scene?.door ?? SINGLE_DOORS[0]
  return (
    <div
      className={`door-fx v-${variant} is-${phase}`}
      aria-hidden="true"
      style={{ '--door-img': `url(${door.src})`, '--dr': door.ratio }}
    >
      {phase !== 'idle' && (
        <div className="door-scene">
          <div className="door-scene__opening">
            <DoorLeaves variant={variant} />
          </div>
          <i className="door-scene__wall is-top" />
          <i className="door-scene__wall is-bottom" />
          <i className="door-scene__wall is-left" />
          <i className="door-scene__wall is-right" />
          <i className="door-scene__casing" />
          <i className="door-scene__floor" />
          <div className="door-scene__brand">
            <span className={brand.length > 4 ? 'is-long' : ''}>{brand}</span>
            <small>{brandSubtitle(brand)}</small>
          </div>
        </div>
      )}
    </div>
  )
}
