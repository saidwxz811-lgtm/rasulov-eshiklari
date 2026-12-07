// One motion language for the whole site: every duration and easing used by
// the door transition, the page entrance and the scroll reveals lives here.
// CSS reads the same values through custom properties (applyMotionTokens).

/** Door transition timeline, in ms from the click. */
export const DOOR_TIMELINE = {
  total: 1700,
  cover: [0, 380], // dark layer fades in, camera starts a slow dolly-in
  handle: [380, 520], // latch releases: a small nudge and a "click" shake
  open: [520, 1150], // door swings inward with a spring settle, light spills out
  push: [950, 1450], // camera walks through the threshold, FOV widens
  flood: [1180, 1340], // the light beyond fills the screen with the page colour
  reveal: [1300, 1700], // overlay fades, the new page staggers in
} as const

/** Door geometry and camera values tied to the choreography. */
export const DOOR_MOTION = {
  openAngle: 82, // degrees: the leaf stops short of the wall, still in view
  pivotAngle: 90,
  handleNudge: 0.9, // degrees the leaf gives when the latch releases
  leverPress: 28, // degrees the lever is pressed down before the door opens
  dollyFrom: 0.6, // metres further back at the start of the cover
  fovFrom: 45,
  fovTo: 60,
} as const

/** Page entrance after the door. */
export const PAGE_MOTION = {
  stagger: 50, // ms between heading, text and cards
  enter: 700, // ms per item
  reducedFade: 200, // ms crossfade used for prefers-reduced-motion
} as const

/** CSS easing curves (shared by keyframes through custom properties). */
export const CSS_EASE = {
  outExpo: 'cubic-bezier(.16,1,.3,1)',
  inOutCubic: 'cubic-bezier(.65,0,.35,1)',
  inCubic: 'cubic-bezier(.32,0,.67,0)',
} as const

/** The same curves as functions, for JS/WebGL motion. */
export const ease = {
  linear: (t: number) => t,
  outExpo: (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inCubic: (t: number) => t * t * t,
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2,
  // Damped spring starting at rest: eases in, overshoots ~4 %, settles at 1.
  spring: (t: number) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    const decay = 5.5
    const freq = 5.4
    const x = 1 - Math.exp(-decay * t) * (Math.cos(freq * t) + (decay / freq) * Math.sin(freq * t))
    // Pin the end exactly to 1 (the spring is within 0.4 % of it by then).
    return x + (1 - (1 - Math.exp(-decay) * (Math.cos(freq) + (decay / freq) * Math.sin(freq)))) * t
  },
}

/** Progress (0..1) of `ms` through a [start, end] window. */
export const progress = (ms: number, [start, end]: readonly [number, number]) =>
  Math.min(1, Math.max(0, (ms - start) / (end - start)))

/** Publish the tokens as CSS custom properties on :root. */
export function applyMotionTokens(root: HTMLElement = document.documentElement) {
  const set = (name: string, value: string) => root.style.setProperty(name, value)
  set('--ease-out-expo', CSS_EASE.outExpo)
  set('--ease-in-out-cubic', CSS_EASE.inOutCubic)
  set('--ease-in-cubic', CSS_EASE.inCubic)
  set('--page-stagger', `${PAGE_MOTION.stagger}ms`)
  set('--page-enter', `${PAGE_MOTION.enter}ms`)
  set('--reduced-fade', `${PAGE_MOTION.reducedFade}ms`)
  set('--door-cover', `${DOOR_TIMELINE.cover[1]}ms`)
  set('--door-reveal', `${DOOR_TIMELINE.reveal[1] - DOOR_TIMELINE.reveal[0]}ms`)
  // The brand leaves as the latch releases, before the door swings.
  set('--door-brand-out', `${DOOR_TIMELINE.handle[0] + 60 - DOOR_TIMELINE.cover[1]}ms`)
}
