// Finds the handle drawn on each door photo, so the 3D handle of the page
// transition can sit exactly over it (and its rosette cover it).
//
//   node scripts/door-fx/find-handles.mjs [--sheet out.jpg]
//
// Reads the processed leaf albedo (public/images/doors/maps/<id>.webp, made by
// build-door-fx.mjs) and looks, on the handle side at handle height, for the
// largest compact blob that does not look like the paint. Writes
// scripts/door-fx/handles.json: per photo { box: [x0, y0, x1, y1] (leaf
// fractions, y from the top), uv (lever axis), plate (rosette and key plate
// column), lever [length, thickness], dir (1: lever points right), style:
// 'gold' | 'black' | 'chrome', key: { top, bottom, x, width } of a key left
// in the lock below its key plate, if any, gap: [rosette bottom, key plate
// top] where the two are apart }, and copies them into the door manifest. Hand
// measurements in scripts/door-fx/leaves.json `_handle` win over detection.
// --sheet draws every box over its leaf for checking by eye.
import sharp from 'sharp'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { allDoorScenes } from '../../src/data/doorScene.js'

const ROOT = new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const MAPS = join(ROOT, 'public/images/doors/maps')
const manifest = JSON.parse(readFileSync(join(ROOT, 'src/components/doorFx.manifest.json'), 'utf8'))
const config = JSON.parse(readFileSync(join(ROOT, 'scripts/door-fx/leaves.json'), 'utf8'))
const overrides = config._handle ?? {}

function toLab(r, g, b) {
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.9505)
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B)
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

// The image of each processed photo, with the side its handle is on.
const byImage = new Map()
for (const scene of allDoorScenes()) if (manifest[scene.image]) byImage.set(scene.image, scene)

async function load(info) {
  const { data, info: size } = await sharp(join(MAPS, `${info.id}.webp`)).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const mask = await sharp(join(MAPS, `${info.id}-m.webp`)).removeAlpha().resize(size.width, size.height).raw().toBuffer()
  return { data, mask, w: size.width, h: size.height }
}

// The handle inside one search window [x0, x1] (leaf fractions), at handle
// height: the lever-and-rosette blob plus any key plate just below or above.
function detect({ data, mask, w, h }, x0, x1, dir) {
  const px = (x, y) => (y * w + x) * 3
  const [y0, y1] = [0.36, 0.72]
  const X0 = Math.round(x0 * w)
  const X1 = Math.round(x1 * w)
  const Y0 = Math.round(y0 * h)
  const Y1 = Math.round(y1 * h)
  const rw = X1 - X0
  const rh = Y1 - Y0
  // Paint: median Lab of the window.
  const labs = []
  for (let y = Y0; y < Y1; y += 3) for (let x = X0; x < X1; x += 3) labs.push(toLab(data[px(x, y)] / 255, data[px(x, y) + 1] / 255, data[px(x, y) + 2] / 255))
  const med = [0, 1, 2].map((c) => labs.map((l) => l[c]).sort((a, b) => a - b)[Math.floor(labs.length / 2)])
  const on = new Uint8Array(rw * rh)
  const dist = new Float32Array(rw * rh)
  for (let y = 0; y < rh; y += 1) {
    for (let x = 0; x < rw; x += 1) {
      const i = px(X0 + x, Y0 + y)
      if (mask[i] > 100) continue // glass
      const [L, a, b] = toLab(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255)
      const d = Math.hypot(0.55 * (L - med[0]), a - med[1], b - med[2])
      dist[y * rw + x] = d
      on[y * rw + x] = d > 20 || mask[i + 2] > 120 ? 1 : 0
    }
  }
  // Close small gaps (lever to rosette), then connected components.
  const grow = (m, r) => {
    const out = new Uint8Array(m.length)
    for (let y = 0; y < rh; y += 1) for (let x = 0; x < rw; x += 1) {
      if (!m[y * rw + x]) continue
      for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) {
        const yy = y + dy
        const xx = x + dx
        if (yy >= 0 && yy < rh && xx >= 0 && xx < rw) out[yy * rw + xx] = 1
      }
    }
    return out
  }
  const closed = grow(on, 3)
  const label = new Int32Array(rw * rh).fill(-1)
  const blobs = []
  for (let i = 0; i < rw * rh; i += 1) {
    if (!closed[i] || label[i] >= 0) continue
    const stack = [i]
    label[i] = blobs.length
    const blob = { x0: rw, x1: 0, y0: rh, y1: 0, area: 0, hits: 0 }
    while (stack.length) {
      const j = stack.pop()
      const x = j % rw
      const y = (j - x) / rw
      blob.area += 1
      blob.hits += on[j]
      blob.x0 = Math.min(blob.x0, x)
      blob.x1 = Math.max(blob.x1, x)
      blob.y0 = Math.min(blob.y0, y)
      blob.y1 = Math.max(blob.y1, y)
      for (const k of [j - 1, j + 1, j - rw, j + rw]) {
        if (k < 0 || k >= rw * rh || (k === j - 1 && x === 0) || (k === j + 1 && x === rw - 1)) continue
        if (closed[k] && label[k] < 0) {
          label[k] = blobs.length
          stack.push(k)
        }
      }
    }
    blobs.push(blob)
  }
  // A handle: compact (no long moulding or glazing bar), not touching the
  // window's top or bottom, a sensible size; the biggest such blob wins.
  const ok = (b) => {
    const pw = b.x1 - b.x0 + 1
    const ph = b.y1 - b.y0 + 1
    if (b.y0 <= 1 || b.y1 >= rh - 2) return false
    if (ph / h > 0.2 || pw / w > 0.22 || b.hits < 25) return false
    return ph / pw < 5 && pw / ph < 9
  }
  let best = null
  for (const b of blobs) {
    if (!ok(b) || b.hits < 40) continue
    const cy = (Y0 + (b.y0 + b.y1) / 2) / h
    const score = b.hits * (1 - Math.min(0.8, Math.abs(cy - 0.52) * 3))
    if (!best || score > best.score) best = { ...b, score }
  }
  if (!best) return null
  // Key plate (escutcheon): a smaller blob just below or above, in line.
  for (const b of blobs) {
    if (b === best || !ok(b)) continue
    const gap = Math.max(b.y0 - best.y1, best.y0 - b.y1) / h
    const overlap = Math.min(b.x1, best.x1) - Math.max(b.x0, best.x0)
    const vOverlap = Math.min(b.y1, best.y1) - Math.max(b.y0, best.y0)
    const hGap = Math.max(b.x0 - best.x1, best.x0 - b.x1) / w
    const keyPlate = gap < 0.075 && overlap > -4 && (b.x1 - b.x0) < (best.x1 - best.x0) * 1.2
    const leverTip = vOverlap > 0 && hGap < 0.05 && b.y1 - b.y0 < (best.y1 - best.y0) * 1.2
    if (keyPlate || leverTip) {
      best.x0 = Math.min(best.x0, b.x0)
      best.x1 = Math.max(best.x1, b.x1)
      best.y0 = Math.min(best.y0, b.y0)
      best.y1 = Math.max(best.y1, b.y1)
    }
  }
  // Its colour decides the material.
  let sum = [0, 0, 0]
  let count = 0
  for (let y = best.y0; y <= best.y1; y += 1) for (let x = best.x0; x <= best.x1; x += 1) {
    if (!on[y * rw + x]) continue
    const i = px(X0 + x, Y0 + y)
    sum = sum.map((s, c) => s + data[i + c] / 255)
    count += 1
  }
  const [r, g, b] = sum.map((s) => s / count)
  const max = Math.max(r, g, b)
  const sat = max ? (max - Math.min(r, g, b)) / max : 0
  const style = r > b * 1.25 && sat > 0.28 && max > 0.35 ? 'gold' : max < 0.32 ? 'black' : 'chrome'

  // Its parts. The lever is the widest horizontal band; the rosette, the
  // back plate and the key plate form the column at the lever's root.
  const rows = []
  for (let y = best.y0; y <= best.y1; y += 1) {
    let lo = Infinity
    let hi = -Infinity
    for (let x = best.x0; x <= best.x1; x += 1) if (on[y * rw + x]) {
      lo = Math.min(lo, x)
      hi = Math.max(hi, x)
    }
    rows.push({ y, lo, hi, span: hi >= lo ? hi - lo + 1 : 0 })
  }
  const widest = rows.reduce((m, row) => (row.span > m.span ? row : m), rows[0])
  let b0 = widest.y
  let b1 = widest.y
  while (b0 > best.y0 && rows[b0 - 1 - best.y0].span > 0.6 * widest.span) b0 -= 1
  while (b1 < best.y1 && rows[b1 + 1 - best.y0].span > 0.6 * widest.span) b1 += 1
  const band = rows.filter((row) => row.y >= b0 && row.y <= b1)
  let tip = dir > 0 ? Math.max(...band.map((row) => row.hi)) : Math.min(...band.map((row) => row.lo))
  // Lever tips are often a bright highlight: follow the band outwards at a
  // lower contrast, across gaps of a few pixels.
  for (let miss = 0, x = tip + dir; x >= 0 && x < rw && miss < 5; x += dir) {
    let hit = false
    for (let y = b0; y <= b1; y += 1) if (dist[y * rw + x] > 8) hit = true
    if (hit) {
      tip = x
      miss = 0
    } else miss += 1
  }
  const xs = []
  rows.forEach((row) => {
    if (row.y >= b0 && row.y <= b1) return
    for (let x = row.lo; x <= row.hi; x += 1) if (on[row.y * rw + x]) xs.push(x)
  })
  xs.sort((p, q) => p - q)
  const thick = b1 - b0 + 1
  const root = dir > 0 ? Math.min(...band.map((row) => row.lo)) : Math.max(...band.map((row) => row.hi))
  let c0
  let c1
  if (xs.length > 30) {
    c0 = xs[Math.floor(xs.length * 0.04)]
    c1 = xs[Math.floor(xs.length * 0.96)]
  } else {
    // Lever on a small rosette: the rosette is about twice the lever's height.
    const rose = Math.round(thick * 1.9)
    c0 = dir > 0 ? root : root - rose
    c1 = dir > 0 ? root + rose : root
  }
  const pivotX = (c0 + c1 + 1) / 2
  const pivotY = (b0 + b1 + 1) / 2
  const fx = (x) => Number(((X0 + x) / w).toFixed(4))
  const fy = (y) => Number(((Y0 + y) / h).toFixed(4))
  const allX0 = Math.min(best.x0, dir < 0 ? tip : best.x0)
  const allX1 = Math.max(best.x1, dir > 0 ? tip : best.x1)
  return {
    uv: [fx(pivotX), fy(pivotY)], // lever axis (rosette centre)
    box: [fx(allX0), fy(best.y0), fx(allX1 + 1), fy(best.y1 + 1)], // the whole drawn handle
    plate: [fx(c0), fy(Math.min(best.y0, b0)), fx(c1 + 1), fy(best.y1 + 1)], // rosette / back plate / key plate column
    lever: [Number((((dir > 0 ? allX1 + 1 : allX0) - pivotX) * dir / w).toFixed(4)), Number((thick / h).toFixed(4))], // length (u), thickness (v)
    dir,
    style,
  }
}

// A key left in the lock, hanging below the key plate. Going down the
// column under the rosette, rows as wide as the column are the key plate;
// the narrow rows that follow the last of them, the key. Returns { top (the
// key plate's bottom edge), bottom, x (centre), width } in leaf fractions,
// or null.
function findKey({ data, mask, w, h }, { plate, uv }) {
  const px = (x, y) => (y * w + x) * 3
  const pw = (plate[2] - plate[0]) * w
  const X0 = Math.max(0, Math.round(plate[0] * w - pw * 0.15))
  const X1 = Math.min(w, Math.round(plate[2] * w + pw * 0.15))
  const Y0 = Math.round(uv[1] * h + pw * 0.55)
  const Y1 = Math.min(h, Math.round((plate[3] + 0.09) * h))
  const lab = (x, y) => {
    const i = px(x, y)
    return toLab(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255)
  }
  // Paint: the strips either side of the column, same rows.
  const ref = []
  for (let y = Y0; y < Y1; y += 2) {
    for (let x = Math.max(0, X0 - Math.round(pw * 0.6)); x < X0; x += 2) ref.push(lab(x, y))
    for (let x = X1; x < Math.min(w, X1 + Math.round(pw * 0.6)); x += 2) ref.push(lab(x, y))
  }
  if (ref.length < 20) return null
  const med = [0, 1, 2].map((c) => ref.map((l) => l[c]).sort((p, q) => p - q)[Math.floor(ref.length / 2)])
  let lastWide = -1
  let rows = []
  let miss = 0
  for (let y = Y0; y < Y1; y += 1) {
    let lo = Infinity
    let hi = -Infinity
    let n = 0
    for (let x = X0; x < X1; x += 1) {
      if (mask[px(x, y)] > 100) continue
      const [L, a, b] = lab(x, y)
      if (Math.hypot(0.8 * (L - med[0]), a - med[1], b - med[2]) > 8) {
        lo = Math.min(lo, x)
        hi = Math.max(hi, x)
        n += 1
      }
    }
    const span = n >= 1 ? hi - lo + 1 : 0
    // Narrow rows long enough to be a key (not the rosette's last rows).
    const key = rows.length > 0 && (rows[rows.length - 1].y - rows[0].y + 1) / h >= 0.012
    if (rows.length && (y - rows[0].y) / h > 0.075) break // no key is longer
    if (span >= 0.7 * pw && n >= 0.5 * span) {
      if (key) break // a moulding or a glazing bar below the key
      lastWide = y // still the key plate (or a round one's widest rows)
      rows = []
      miss = 0
    } else if (span > 0) {
      if (lastWide >= 0) rows.push({ y, lo, hi })
      miss = 0
    } else if (rows.length && ++miss >= 3) {
      if (key) break
      rows = []
      miss = 0
    }
  }
  if (lastWide < 0 || rows.length < 3) return null
  const top = (lastWide + 1) / h
  const bottom = (rows[rows.length - 1].y + 1) / h
  if (bottom - top < 0.012) return null
  // Width and centre from the blade (the lower two thirds, below the bow).
  const lower = rows.slice(Math.floor(rows.length / 3))
  const spans = lower.map((r) => r.hi - r.lo + 1).sort((p, q) => p - q)
  const width = spans[Math.floor(spans.length * 0.75)]
  if (width > 0.55 * pw) return null // as wide as the plate: not a key
  const x = lower.reduce((sum, r) => sum + (r.lo + r.hi + 1) / 2, 0) / lower.length
  const f = (v) => Number(v.toFixed(4))
  return { top: f(top), bottom: f(bottom), x: f(x / w), width: f(width / w) }
}

// The gap between the rosette and a separate key plate below it: going down
// the column from the lever axis, a run of rows without the handle's colour
// between two solid stretches. Returns [rosette bottom, key plate top] in
// leaf fractions, or null (one long plate, or no key plate).
function findGap({ data, mask, w, h }, { plate, uv, key }) {
  const px = (x, y) => (y * w + x) * 3
  const X0 = Math.round(plate[0] * w)
  const X1 = Math.round(plate[2] * w)
  const pw = X1 - X0
  const Y0 = Math.round(uv[1] * h)
  const Y1 = Math.min(h, Math.round((key ? key.top : plate[3]) * h))
  const lab = (x, y) => {
    const i = px(x, y)
    return toLab(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255)
  }
  const ref = []
  for (let y = Y0; y < Y1; y += 2) {
    for (let x = Math.max(0, X0 - pw); x < X0 - 2; x += 2) ref.push(lab(x, y))
    for (let x = X1 + 2; x < Math.min(w, X1 + pw); x += 2) ref.push(lab(x, y))
  }
  if (ref.length < 20 || pw < 4) return null
  const med = [0, 1, 2].map((c) => ref.map((l) => l[c]).sort((p, q) => p - q)[Math.floor(ref.length / 2)])
  let gapStart = -1
  for (let y = Y0; y < Y1; y += 1) {
    let n = 0
    for (let x = X0; x < X1; x += 1) {
      if (mask[px(x, y)] > 100) continue
      const [L, a, b] = lab(x, y)
      if (Math.hypot(0.8 * (L - med[0]), a - med[1], b - med[2]) > 10) n += 1
    }
    if (n >= 0.5 * pw) {
      // Solid again after a clear gap, below the rosette's middle: a key plate.
      if (gapStart >= 0 && y - gapStart >= 3 && gapStart - Y0 >= 0.3 * pw) {
        const f = (v) => Number(v.toFixed(4))
        return [f(gapStart / h), f(y / h)]
      }
      gapStart = -1
    } else if (gapStart < 0) gapStart = y
  }
  return null
}

const result = {}
for (const [image, info] of Object.entries(manifest)) {
  const scene = byImage.get(image)
  if (!scene) continue
  const img = await load(info)
  const key = image.replace('/images/', '')
  let found
  if (scene.leaves === 2) {
    // A handle on each side of the seam (the passive leaf often has one too).
    const s = info.split ?? 0.5
    found = { handles: [detect(img, s - 0.2, s - 0.004, -1), detect(img, s + 0.004, s + 0.2, 1)].filter(Boolean) }
  } else {
    const d = scene.handleSide === 'left' ? detect(img, 0.012, 0.3, 1) : detect(img, 0.7, 0.988, -1)
    found = { handles: d ? [d] : [] }
  }
  result[image] = { ...found, ...(overrides[key] ?? {}), shape: config._handleShape?.[info.id] ?? 'square', ...(overrides[key] ? { checked: 'by hand' } : {}) }
  // A key left in the lock below each handle's key plate.
  result[image].handles = result[image].handles.map((handle, i) => {
    const byHand = i === 0 ? config._key?.[key] : undefined
    const found = byHand ?? (handle.key === undefined ? findKey(img, handle) : handle.key)
    const withKey = found ? { ...handle, key: found } : handle
    // And the gap between rosette and key plate, if they are apart.
    const gap = withKey.gap === undefined ? findGap(img, withKey) : withKey.gap
    return gap ? { ...withKey, gap } : withKey
  })
  process.stdout.write(`${info.id.padEnd(30)} ${JSON.stringify(result[image])}\n`)
}
writeFileSync(join(ROOT, 'scripts/door-fx/handles.json'), `${JSON.stringify(result, null, 1)}\n`)
// The 3D stage reads them from the door manifest.
for (const [image, entry] of Object.entries(result)) {
  manifest[image].handles = entry.handles.map(({ uv, plate, lever, dir, style, key, gap }) => ({ uv, plate, lever, dir, style, ...(key ? { key } : {}), ...(gap ? { gap } : {}) }))
  manifest[image].handleShape = entry.shape
}
writeFileSync(join(ROOT, 'src/components/doorFx.manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`)

const sheetAt = process.argv.indexOf('--sheet')
if (sheetAt > 0) {
  const TW = 200
  const TH = 340
  const tiles = []
  for (const [image, info] of Object.entries(manifest)) {
    const entry = result[image]
    if (!entry) continue
    const thumb = await sharp(join(MAPS, `${info.id}.webp`)).resize(TW, TH, { fit: 'fill' }).toBuffer()
    const rects = entry.handles.map(({ box: [bx0, by0, bx1, by1] }) => `<rect x="${bx0 * TW}" y="${by0 * TH}" width="${(bx1 - bx0) * TW}" height="${(by1 - by0) * TH}" fill="none" stroke="#ff0050" stroke-width="2"/>`).join('')
    const svg = `<svg width="${TW}" height="${TH + 16}">${rects}<rect y="${TH}" width="${TW}" height="16" fill="#111"/><text x="3" y="${TH + 12}" font-size="10" font-family="Arial" fill="#fff">${info.id} ${entry.handles.map((x) => x.style).join('+') || 'NONE'}</text></svg>`
    tiles.push(await sharp({ create: { width: TW, height: TH + 16, channels: 3, background: '#111' } }).composite([{ input: thumb, top: 0, left: 0 }, { input: Buffer.from(svg), top: 0, left: 0 }]).png().toBuffer())
  }
  const cols = 12
  await sharp({ create: { width: cols * TW, height: Math.ceil(tiles.length / cols) * (TH + 16), channels: 3, background: '#000' } })
    .composite(tiles.map((input, i) => ({ input, left: (i % cols) * TW, top: Math.floor(i / cols) * (TH + 16) })))
    .jpeg({ quality: 85 })
    .toFile(process.argv[sheetAt + 1])
}
