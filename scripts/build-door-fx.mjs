// Builds the door textures for the 3D page transition from the product
// photos. Run with `npm run door-fx` after adding or changing a door photo.
//
// For every photo listed in scripts/door-fx/leaves.json:
//   1. the measured leaf box is snapped to the strongest nearby edges, so only
//      the leaf is used (no casing, wall, floor);
//   2. albedo: the baked-in lighting is flattened (large-scale shading divided
//      out, highlights rolled off), and on glazed doors the glass is turned
//      into frosted glass: the room seen through it is blurred away, only the
//      fine leading and bevel lines are kept;
//   3. normal map from the delit luminance, so panels, carving and the handle
//      catch the 3D lights (flat on glass);
//   4. mask map: R = glass, G = roughness, B = metalness (brass and gold
//      details are metallic, black handles semi-metallic), A = cavity (the
//      hollows of carving and mouldings, darkened in the shader);
//   5. for carved models (listed in _carving) a height map, displaced in 3D.
// Output: public/images/doors/maps/<name>{,-n,-m,-h}.webp and
// src/components/doorFx.manifest.json (leaf ratio, seam, edge colour).
//
// Set DOOR_FX_DEBUG=<dir> to also write the snapped boxes and glass masks
// drawn over each photo, for checking by eye.
import sharp from 'sharp'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const config = JSON.parse(readFileSync(join(ROOT, 'scripts/door-fx/leaves.json'), 'utf8'))
const glassRects = config._glass
const glassOptions = config._glassOptions
const glassMasks = new Map() // key -> { mask, w, h }, reused by colour variants
const OUT_DIR = join(ROOT, 'public/images/doors/maps')
const MANIFEST = join(ROOT, 'src/components/doorFx.manifest.json')
const DEBUG = process.env.DOOR_FX_DEBUG
const ALBEDO_H = 1024
mkdirSync(OUT_DIR, { recursive: true })
if (DEBUG) mkdirSync(DEBUG, { recursive: true })

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v)

// Separable box blur, three passes ~ a gaussian of the given sigma.
function blur(src, w, h, sigma) {
  if (sigma < 0.5) return Float32Array.from(src)
  const r = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2))
  let a = Float32Array.from(src)
  let b = new Float32Array(src.length)
  const pass = (from, to, horizontal) => {
    const len = horizontal ? w : h
    const lines = horizontal ? h : w
    const norm = 1 / (2 * r + 1)
    for (let line = 0; line < lines; line += 1) {
      const at = (i) => (horizontal ? line * w + i : i * w + line)
      let sum = 0
      for (let i = -r; i <= r; i += 1) sum += from[at(clamp(i, 0, len - 1))]
      for (let i = 0; i < len; i += 1) {
        to[at(i)] = sum * norm
        sum += from[at(Math.min(len - 1, i + r + 1))] - from[at(Math.max(0, i - r))]
      }
    }
  }
  for (let k = 0; k < 3; k += 1) {
    pass(a, b, true)
    pass(b, a, false)
  }
  return a
}

const channel = (rgb, n, c) => {
  const out = new Float32Array(n)
  for (let i = 0; i < n; i += 1) out[i] = rgb[i * 3 + c]
  return out
}

function toLab(r, g, b) {
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const R = lin(r)
  const G = lin(g)
  const B = lin(b)
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.9505)
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B)
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

function hsv(r, g, b) {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d > 1e-6) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return [h, max > 0 ? d / max : 0, max]
}

const median = (values) => {
  const sorted = Float32Array.from(values).sort()
  return sorted[Math.floor(sorted.length / 2)]
}

// Snap one edge of the leaf box. The profile across the edge is the median
// brightness along it (median, so hinges and handles do not count). Sides
// and top sit on the dark shadow gap between leaf and casing: the deepest
// valley nearby. The bottom sits where the floor begins: the strongest step
// (or the gap under the leaf).
function snap(gray, W, H, box, edge, window) {
  const [x0, x1, y0, y1] = box
  const vertical = edge === 'left' || edge === 'right' || edge === 'split'
  const guess = { left: x0, right: x1, split: box[4], top: y0, bottom: y1 }[edge]
  const span = vertical ? [y0 + 0.15 * (y1 - y0), y1 - 0.15 * (y1 - y0)] : [x0 + 0.2 * (x1 - x0), x1 - 0.2 * (x1 - x0)]
  const size = vertical ? W : H
  const lo = Math.max(5, Math.round((guess - window) * size))
  const hi = Math.min(size - 6, Math.round((guess + window) * size))
  const a = Math.round(span[0] * (vertical ? H : W))
  const b = Math.round(span[1] * (vertical ? H : W))
  const profile = new Map()
  const at = (p) => {
    if (!profile.has(p)) {
      const values = []
      for (let q = a; q < b; q += 2) values.push(vertical ? gray[q * W + p] : gray[p * W + q])
      profile.set(p, median(values))
    }
    return profile.get(p)
  }
  let best = Math.round(guess * size)
  let bestScore = 0.01
  for (let p = lo; p <= hi; p += 1) {
    const before = at(p - 3)
    const after = at(p + 3)
    const here = at(p)
    const valley = Math.min(before, after) - here
    const score = (edge === 'bottom' ? Math.max(valley, Math.abs(before - after) * 0.8) : valley) * (1 - 0.3 * Math.abs(p / size - guess) / window)
    if (score > bestScore) {
      bestScore = score
      best = p
    }
  }
  return best / size
}

// Morphology and connected components on a 0/1 mask.
function dilate(mask, w, h, r) {
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let on = 0
      for (let dy = -r; dy <= r && !on; dy += 1) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -r; dx <= r; dx += 1) {
          const xx = x + dx
          if (xx >= 0 && xx < w && mask[yy * w + xx]) {
            on = 1
            break
          }
        }
      }
      out[y * w + x] = on
    }
  }
  return out
}
const erode = (mask, w, h, r) => dilate(mask.map((v) => 1 - v), w, h, r).map((v) => 1 - v)

function components(mask, w, h, value) {
  const label = new Int32Array(mask.length).fill(-1)
  const list = []
  const stack = []
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] !== value || label[i] >= 0) continue
    const id = list.length
    let area = 0
    let touchesBorder = false
    let x0 = w
    let x1 = 0
    let y0 = h
    let y1 = 0
    stack.push(i)
    label[i] = id
    while (stack.length) {
      const j = stack.pop()
      area += 1
      const x = j % w
      const y = (j - x) / w
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesBorder = true
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
      for (const k of [j - 1, j + 1, j - w, j + w]) {
        if (k < 0 || k >= mask.length) continue
        if ((k === j - 1 && x === 0) || (k === j + 1 && x === w - 1)) continue
        if (mask[k] === value && label[k] < 0) {
          label[k] = id
          stack.push(k)
        }
      }
    }
    list.push({ area, touchesBorder, x0, x1, y0, y1 })
  }
  return { label, list }
}

// Glass inside the measured glazed areas: every pixel that does not look like
// the paint (muntins, frames) and is not brass or a thin black bar.
function glassMask(rgb, w, h, base, rects, { keepGold = true, whole = false } = {}) {
  const n = w * h
  const lab = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
  for (let i = 0; i < n; i += 1) {
    const [L, a, b] = toLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
    lab[0][i] = L
    lab[1][i] = a
    lab[2][i] = b
  }
  const s = lab.map((c) => blur(c, w, h, 1))
  const inside = new Uint8Array(n)
  rects.forEach(([x0, x1, y0, y1]) => {
    for (let y = Math.round(y0 * h); y < Math.round(y1 * h); y += 1) {
      for (let x = Math.round(x0 * w); x < Math.round(x1 * w); x += 1) inside[y * w + x] = 1
    }
  })
  // Leaded glass with no muntins: the whole area is glass (the leading is
  // kept by the frosting's fine detail).
  if (whole) return inside
  const gold = new Uint8Array(n)
  const dark = new Uint8Array(n)
  for (let i = 0; i < n; i += 1) {
    const [hue, sat, val] = hsv(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
    gold[i] = keepGold && hue > 32 && hue < 60 && sat > 0.36 && val > 0.4 ? 1 : 0
    dark[i] = val < 0.1 ? 1 : 0
  }
  // Solid brass (rosettes) and thin black bars are kept as they are; large
  // dark areas are tinted glass and stay glass.
  const solidGold = dilate(erode(gold, w, h, 1), w, h, 2)
  const darkOpen = dilate(erode(dark, w, h, 3), w, h, 3)
  let mask = new Uint8Array(n)
  for (let i = 0; i < n; i += 1) {
    if (!inside[i]) continue
    const d = Math.hypot(0.6 * (s[0][i] - base[0]), 1.2 * (s[1][i] - base[1]), 1.2 * (s[2][i] - base[2]))
    const bar = dark[i] && !darkOpen[i]
    mask[i] = d > 5 && !solidGold[i] && !bar ? 1 : 0
  }
  // Close pinholes, then fill small enclosed islands (reflections that
  // happen to match the paint); muntins touch the frame and are kept.
  mask = erode(dilate(mask, w, h, 1), w, h, 1).map((v, i) => v & inside[i])
  const comp = components(mask, w, h, 0)
  mask = mask.map((v, i) => (v ? 1 : !comp.list[comp.label[i]].touchesBorder && comp.list[comp.label[i]].area < 0.004 * n && !solidGold[i] ? 1 : 0))
  return mask
}

const hex = (r, g, b) => `#${[r, g, b].map((v) => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('')}`

async function processDoor(key, entry) {
  const src = join(ROOT, 'public/images', key)
  const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const W = info.width
  const H = info.height
  const gray = new Float32Array(W * H)
  for (let i = 0; i < W * H; i += 1) gray[i] = (0.299 * data[i * 3] + 0.587 * data[i * 3 + 1] + 0.114 * data[i * 3 + 2]) / 255

  const box = [...entry]
  box[0] = snap(gray, W, H, box, 'left', 0.02)
  box[1] = snap(gray, W, H, box, 'right', 0.02)
  box[2] = snap(gray, W, H, box, 'top', 0.02)
  box[3] = snap(gray, W, H, box, 'bottom', 0.025)
  if (box[4] != null) box[4] = snap(gray, W, H, box, 'split', 0.012)
  // Hand corrections (fractions added after snapping) where the nearest
  // edge was a casing line, not the leaf.
  const fix = config._fix?.[key] ?? {}
  ;['left', 'right', 'top', 'bottom', 'split'].forEach((edge, i) => {
    if (fix[edge]) box[i] += fix[edge]
  })

  // Crop 2 px inside the snapped lines so no casing or gap shadow is kept.
  const left = Math.round(box[0] * W) + 2
  // The head casing often has a shadowed lip just above the leaf: the top is
  // taken a little lower (the top rail is wide enough to spare it).
  const top = Math.round((box[2] + 0.012) * H) + 2
  const width = Math.round(box[1] * W) - 2 - left
  const height = Math.round(box[3] * H) - 2 - top
  const ratio = width / height
  const w = Math.round((ALBEDO_H * ratio) / 2) * 2
  const h = ALBEDO_H
  const crop = await sharp(src).removeAlpha().extract({ left, top, width, height }).resize(w, h, { kernel: 'lanczos3' }).raw().toBuffer()
  const n = w * h
  const rgb = new Float32Array(n * 3)
  for (let i = 0; i < n * 3; i += 1) rgb[i] = crop[i] / 255

  // Delight: divide out the large-scale lighting only. Highlights get a soft
  // shoulder high up, so the light and shade of carving and mouldings (the
  // relief the photo shows) keep their contrast; a low shoulder flattened
  // white carving into the paint.
  const lum = new Float32Array(n)
  for (let i = 0; i < n; i += 1) lum[i] = 0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2]
  const shade = blur(lum, w, h, w * 0.22)
  const meanShade = shade.reduce((s, v) => s + v, 0) / n
  const delit = new Float32Array(n) // luminance after delighting, before the shoulder
  for (let i = 0; i < n; i += 1) {
    const gain = (meanShade / Math.max(0.04, shade[i])) ** 0.6
    delit[i] = lum[i] * gain
    for (let c = 0; c < 3; c += 1) {
      let v = rgb[i * 3 + c] * gain
      if (v > 0.88) v = 0.88 + (1 - Math.exp(-(v - 0.88) * 3)) * 0.1 // soft shoulder, tops out ~0.98
      rgb[i * 3 + c] = v
    }
  }

  // Paint colour: median of the stiles (and of the seam on double doors).
  const strips = []
  const addStrip = (fx0, fx1) => {
    for (let y = Math.round(h * 0.15); y < h * 0.85; y += 3) {
      for (let x = Math.round(w * fx0); x < w * fx1; x += 2) strips.push(y * w + x)
    }
  }
  addStrip(0.02, 0.06)
  addStrip(0.94, 0.98)
  const base = [0, 1, 2].map((c) => median(strips.map((i) => rgb[i * 3 + c])))

  // Glass (only on glazed models), on a half-size grid.
  const hw = w / 2
  const hh = h / 2
  const options = glassOptions[key] ?? {}
  let glass = new Float32Array(n)
  if (glassRects[key]) {
    let mask
    const ref = options.ref && glassMasks.get(options.ref)
    if (ref) {
      // Same model in another colour: the white variant's mask, in leaf
      // coordinates, is more reliable than this photo's colours.
      mask = new Uint8Array(hw * hh)
      for (let y = 0; y < hh; y += 1) {
        for (let x = 0; x < hw; x += 1) mask[y * hw + x] = ref.mask[Math.min(ref.h - 1, Math.floor((y / hh) * ref.h)) * ref.w + Math.min(ref.w - 1, Math.floor((x / hw) * ref.w))]
      }
    } else {
      const small = await sharp(Buffer.from(rgb.map((v) => clamp(v) * 255)), { raw: { width: w, height: h, channels: 3 } }).resize(hw, hh).raw().toBuffer()
      const smallRgb = Float32Array.from(small, (v) => v / 255)
      mask = glassMask(smallRgb, hw, hh, toLab(...base), glassRects[key], options)
    }
    // Hand fixes in leaf coordinates: `fill` forces glass (a reflection that
    // matches the paint), `keep` forces solid (a brass rosette).
    const paint = (rects, value) => (rects ?? []).forEach(([rx0, rx1, ry0, ry1]) => {
      for (let y = Math.round(ry0 * hh); y < Math.round(ry1 * hh); y += 1) {
        for (let x = Math.round(rx0 * hw); x < Math.round(rx1 * hw); x += 1) mask[y * hw + x] = value
      }
    })
    paint(options.fill, 1)
    paint(options.keep, 0)
    glassMasks.set(key, { mask, w: hw, h: hh })
    // Upsample with a soft edge.
    const up = new Float32Array(n)
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) up[y * w + x] = mask[Math.min(hh - 1, y >> 1) * hw + Math.min(hw - 1, x >> 1)]
    glass = blur(up, w, h, 1.2)
  }
  const frost = glassRects[key] ? (options.frost ?? 1) : 0

  // Height from the delit luminance (lit tops high, shaded hollows low),
  // band-limited: broad brightness changes are no relief.
  const fineLum = blur(delit, w, h, 1.1)
  const broadLum = blur(delit, w, h, 28)
  const heightField = Float32Array.from({ length: n }, (_, i) => fineLum[i] - 0.85 * broadLum[i])
  // Normal map from that height (before the glass is frosted).
  const relief = (key.startsWith('tubo/') ? 2.2 : 3.2) * (w / 400)
  const normal = Buffer.alloc(n * 3)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x
      const dx = heightField[y * w + Math.min(w - 1, x + 1)] - heightField[y * w + Math.max(0, x - 1)]
      const dy = heightField[Math.min(h - 1, y + 1) * w + x] - heightField[Math.max(0, y - 1) * w + x]
      const flat = 1 - glass[i]
      const nx = -dx * relief * flat
      const ny = dy * relief * flat // image y runs down, normal-map y up
      const len = Math.hypot(nx, ny, 1)
      normal[i * 3] = Math.round((nx / len * 0.5 + 0.5) * 255)
      normal[i * 3 + 1] = Math.round((ny / len * 0.5 + 0.5) * 255)
      normal[i * 3 + 2] = Math.round((1 / len * 0.5 + 0.5) * 255)
    }
  }

  // Frosted glass: the scene behind is replaced by soft warm light, fine
  // leading and bevels (high frequencies) are kept.
  if (frost) {
    const chans = [0, 1, 2].map((c) => channel(rgb, n, c))
    const soft = chans.map((c) => blur(c, w, h, w * 0.05))
    const fine = chans.map((c) => blur(c, w, h, 1.6))
    const tone = [0.86, 0.83, 0.78]
    for (let i = 0; i < n; i += 1) {
      const m = glass[i] * frost
      if (m <= 0.001) continue
      for (let c = 0; c < 3; c += 1) {
        const frosted = tone[c] * 0.7 + soft[c][i] * 0.3 + (chans[c][i] - fine[c][i]) * 0.85
        rgb[i * 3 + c] = rgb[i * 3 + c] * (1 - m) + frosted * m
      }
    }
  }

  // Cavity / ambient occlusion from the height: a point lower than its
  // surroundings (the hollows of carving, the groove beside a moulding) is
  // darkened in the shader; flat paint and glass stay at 1.
  const around = blur(heightField, w, h, 5)
  const cavity = Float32Array.from({ length: n }, (_, i) => clamp(1 - Math.max(0, around[i] - heightField[i]) * 3.2 * (1 - glass[i]), 0.35, 1))

  // Mask map: R glass, G roughness, B metalness, A cavity.
  const maskMap = Buffer.alloc(n * 4)
  for (let i = 0; i < n; i += 1) {
    const [hue, sat, val] = hsv(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
    const g = glass[i]
    let rough = 0.46
    let metal = 0
    if (g < 0.5 && hue > 34 && hue < 58 && sat > 0.33 && val > 0.42) {
      rough = 0.3 // brass, gilding
      metal = 0.9
    } else if (g < 0.5 && val < 0.14 && sat < 0.35) {
      rough = 0.34 // black handles and hinges
      metal = 0.55
    }
    rough = rough * (1 - g) + 0.12 * g
    metal *= 1 - g
    maskMap[i * 4] = Math.round(g * 255)
    maskMap[i * 4 + 1] = Math.round(rough * 255)
    maskMap[i * 4 + 2] = Math.round(metal * 255)
    maskMap[i * 4 + 3] = Math.round(cavity[i] * 255)
  }

  const name = basename(key, '.webp')
  const albedo = Buffer.from(rgb.map((v) => Math.round(clamp(v) * 255)))
  const raw = (buf, channels = 3) => sharp(buf, { raw: { width: w, height: h, channels } })
  await raw(albedo).webp({ quality: 80 }).toFile(join(OUT_DIR, `${name}.webp`))
  await raw(normal).resize(w / 2, h / 2).webp({ quality: 88 }).toFile(join(OUT_DIR, `${name}-n.webp`))
  await raw(maskMap, 4).resize(w / 2, h / 2).webp({ quality: 88, alphaQuality: 90 }).toFile(join(OUT_DIR, `${name}-m.webp`))

  // Height map for displaced carving (listed in _carving): the band-passed
  // delit luminance, 0.5 = the flat paint, lit tops up, hollows down.
  if (config._carving?.includes(key)) {
    const fine = blur(delit, w, h, 1.4)
    const broad = blur(delit, w, h, 16)
    const band = Float32Array.from({ length: n }, (_, i) => fine[i] - broad[i])
    const spread = Math.sqrt(band.reduce((s, v) => s + v * v, 0) / n) || 1
    const height = Buffer.from(band.map((v) => Math.round(clamp(0.5 + (v / spread) * 0.16) * 255)))
    await sharp(height, { raw: { width: w, height: h, channels: 1 } }).webp({ quality: 90 }).toFile(join(OUT_DIR, `${name}-h.webp`))
  }

  if (DEBUG) {
    const px = (v, s) => Math.round(v * s)
    const lines = [
      `<rect x="${px(box[0], W)}" y="${px(box[2], H)}" width="${px(box[1] - box[0], W)}" height="${px(box[3] - box[2], H)}" fill="none" stroke="#ff0040" stroke-width="3"/>`,
      box[4] != null ? `<line x1="${px(box[4], W)}" y1="${px(box[2], H)}" x2="${px(box[4], W)}" y2="${px(box[3], H)}" stroke="#00c8ff" stroke-width="3"/>` : '',
    ]
    await sharp(src).composite([{ input: Buffer.from(`<svg width="${W}" height="${H}">${lines.join('')}</svg>`) }]).jpeg({ quality: 70 }).toFile(join(DEBUG, `${name}-box.jpg`))
    const preview = Buffer.alloc(n * 3)
    for (let i = 0; i < n; i += 1) {
      for (let c = 0; c < 3; c += 1) preview[i * 3 + c] = Math.round(clamp(rgb[i * 3 + c] * (1 - glass[i] * 0.5) + (c === 2 ? glass[i] * 0.5 : 0)) * 255)
    }
    await raw(preview).jpeg({ quality: 75 }).toFile(join(DEBUG, `${name}-leaf.jpg`))
  }

  const split = box[4] != null ? (box[4] * W - left) / width : undefined
  return {
    id: name,
    ratio: Number(ratio.toFixed(4)),
    ...(split != null ? { split: Number(split.toFixed(4)) } : {}),
    edge: hex(...base),
    glass: Boolean(glassRects[key]),
    // Where the leaf sits in the original photo (fallback texture while the
    // processed maps load): [u0, v0, u1, v1] with v from the top.
    crop: [left / W, top / H, (left + width) / W, (top + height) / H].map((v) => Number(v.toFixed(4))),
  }
}

const manifest = {}
const refs = new Set(Object.values(glassOptions).map((o) => o.ref).filter(Boolean))
const keys = Object.keys(config).filter((k) => !k.startsWith('_')).sort((a, b) => Number(refs.has(b)) - Number(refs.has(a)))
const only = process.argv[2]
for (const key of keys) {
  if (only && !key.includes(only)) continue
  manifest[`/images/${key}`] = await processDoor(key, config[key])
  process.stdout.write(`${key} ${JSON.stringify(manifest[`/images/${key}`])}\n`)
}

if (!only) {
  // Keep the handles found by find-handles.mjs (run it after this script).
  let previous = {}
  try {
    previous = JSON.parse(readFileSync(MANIFEST, 'utf8'))
  } catch {
    // first run
  }
  for (const [image, entry] of Object.entries(manifest)) {
    if (previous[image]?.handles) Object.assign(entry, { handles: previous[image].handles, handleShape: previous[image].handleShape })
  }
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 1)}\n`)
}
