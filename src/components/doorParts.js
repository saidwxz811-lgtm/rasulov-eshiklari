// Geometry for the 3D door scene (doorStage.js): mouldings swept along the
// panel lines of the product photo, and the casings (flat, classic, classic
// with corner blocks or a cornice cap, and the pilaster-and-crown surround of
// the carved models).
//
// A moulding is a real profile (in millimetres, measured off the photos and
// classic joinery) swept along a path: sharp corners are mitred at 45 degrees
// with their own normals (the joint reads as a line, as on real joinery), gentle
// curves stay smooth. Every piece casts and receives shadows.
import * as THREE from 'three'

const mm = (v) => v / 1000

// ---- Profiles ---------------------------------------------------------------
// A profile is a list of [p, d] points in metres: p across the moulding (from
// the path outwards, along the path's left normal), d out of the surface. It
// runs from a foot (d = 0) over the top to the other foot.

// Points of a THREE.Path drawn in millimetres, in metres.
function pathPoints(draw, divisions = 5) {
  const path = new THREE.Path()
  draw(path)
  const points = path.getPoints(divisions).map((v) => [mm(v.x), mm(v.y)])
  return points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-7)
}

// Panel mouldings, across a band `w` (metres).
// classic: a bolection-type moulding 8 mm proud: cove up from the outer foot,
// a rounded torus, an ogee down to a fillet at the field.
function classicMoulding(w) {
  const W = w * 1000
  return pathPoints((s) => {
    s.moveTo(0, 0)
    s.lineTo(0, 1.4)
    s.quadraticCurveTo(0, 3.2, W * 0.1, 4.2) // cove
    s.quadraticCurveTo(W * 0.2, 5, W * 0.24, 6.6)
    s.quadraticCurveTo(W * 0.3, 8, W * 0.4, 8) // torus
    s.quadraticCurveTo(W * 0.5, 8, W * 0.54, 6.8)
    s.bezierCurveTo(W * 0.6, 5.2, W * 0.7, 5, W * 0.78, 4.2) // ogee
    s.quadraticCurveTo(W * 0.86, 3.4, W * 0.9, 2.4)
    s.lineTo(W * 0.92, 2.4) // fillet at the field
    s.quadraticCurveTo(W, 2.4, W, 0.6)
    s.lineTo(W, 0)
  })
}
// flat: a low flat step, 3.5 mm, both arrises rounded.
function flatMoulding(w) {
  const W = w * 1000
  const r = Math.min(1.6, W * 0.2)
  return pathPoints((s) => {
    s.moveTo(0, 0)
    s.lineTo(0, 3.5 - r)
    s.quadraticCurveTo(0, 3.5, r, 3.5)
    s.lineTo(W - r, 3.5)
    s.quadraticCurveTo(W, 3.5, W, 3.5 - r)
    s.lineTo(W, 0)
  })
}
// bead: a half-round bead, 4.5 mm.
function beadMoulding(w) {
  const points = [[0, 0]]
  for (let i = 0; i <= 10; i += 1) {
    const t = (i / 10) * Math.PI
    points.push([w * (0.5 - 0.5 * Math.cos(t)), mm(4.5) * Math.sin(t)])
  }
  return points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-7)
}
export const PANEL_PROFILES = { classic: classicMoulding, flat: flatMoulding, bead: beadMoulding }

// Casing profiles, p from the opening outwards.
// classic: bevelled step at the opening, cove up to the fascia, an ogee, the
// back band with a rounded edge: three steps (12, 15.5 and 17 mm).
const classicCasing = () =>
  pathPoints((s) => {
    s.moveTo(0, 0)
    s.lineTo(0, 10.5)
    s.quadraticCurveTo(0, 12, 1.5, 12) // bevelled arris
    s.lineTo(9, 12) // first step
    s.quadraticCurveTo(11, 12, 11, 14) // cove
    s.quadraticCurveTo(11, 15.5, 12.5, 15.5)
    s.lineTo(56, 15.5) // fascia
    s.bezierCurveTo(63, 15.5, 65, 17, 71, 17) // ogee
    s.lineTo(84, 17) // back band
    s.quadraticCurveTo(90, 17, 90, 12.5)
    s.lineTo(90, 0)
  })
// flat: a plain 70 mm board, 12 mm, eased arrises.
const flatCasing = () =>
  pathPoints((s) => {
    s.moveTo(0, 0)
    s.lineTo(0, 9)
    s.quadraticCurveTo(0, 12, 3, 12)
    s.lineTo(67, 12)
    s.quadraticCurveTo(70, 12, 70, 9)
    s.lineTo(70, 0)
  })
// reeded: four rounded reeds between eased edges (85 mm, 18 mm).
const reededCasing = (width = 85, reeds = 4) =>
  pathPoints((s) => {
    s.moveTo(0, 0)
    s.lineTo(0, 12)
    s.quadraticCurveTo(0, 15, 3, 15)
    const start = 6
    const pitch = (width - 2 * start) / reeds
    s.lineTo(start, 15)
    for (let i = 0; i < reeds; i += 1) {
      const a = start + i * pitch
      s.lineTo(a + 1, 15)
      s.bezierCurveTo(a + 1, 19, a + pitch - 1, 19, a + pitch - 1, 15)
    }
    s.lineTo(width - 3, 15)
    s.quadraticCurveTo(width, 15, width, 12)
    s.lineTo(width, 0)
  }, 6)
// narrow architrave bead round the opening of a pilaster surround (27 mm).
const beadCasing = () =>
  pathPoints((s) => {
    s.moveTo(0, 0)
    s.lineTo(0, 12)
    s.quadraticCurveTo(0, 14, 2, 14)
    s.lineTo(8, 14)
    s.quadraticCurveTo(10, 14, 10, 16)
    s.quadraticCurveTo(10, 19, 13, 19)
    s.lineTo(20, 19)
    s.quadraticCurveTo(27, 19, 27, 13)
    s.lineTo(27, 0)
  })
// crown cornice, p outwards (overhang), d up: fillet, cove, fillet, ogee,
// fillet, the top cap (130 mm tall, 56 mm overhang).
const crownCornice = () =>
  pathPoints((s) => {
    s.moveTo(0, 0)
    s.lineTo(5, 0)
    s.lineTo(5, 12)
    s.quadraticCurveTo(5, 14, 8, 14)
    s.quadraticCurveTo(28, 18, 30, 46) // cove
    s.lineTo(34, 50)
    s.lineTo(34, 58)
    s.bezierCurveTo(34, 78, 50, 74, 50, 94) // ogee
    s.lineTo(52, 97)
    s.lineTo(52, 103)
    s.lineTo(56, 105)
    s.lineTo(56, 125)
    s.quadraticCurveTo(56, 130, 51, 130)
    s.lineTo(0, 130)
  })
// small cap over a classic head: a cove under a 24 mm cap.
const capCornice = () =>
  pathPoints((s) => {
    s.moveTo(0, 0)
    s.lineTo(3, 0)
    s.quadraticCurveTo(12, 2, 14, 10) // cove
    s.lineTo(18, 12)
    s.lineTo(18, 30)
    s.quadraticCurveTo(18, 34, 14, 34)
    s.lineTo(0, 34)
  })

// ---- The sweep --------------------------------------------------------------
const tmpA = new THREE.Vector3()
const tmpB = new THREE.Vector3()
const tmpN = new THREE.Vector3()

/**
 * Sweep `profile` along `points` ([[x, y], ...] in a plane).
 * frame: { origin, ax, ay, up } maps plane (x, y) and the profile's d to 3D.
 * Sharp corners (turn > crease) are mitred with their own normals; with
 * `mitreLine` (metres) a dark hairline is shaded along each mitre (vertex
 * colours). Open paths are closed by end caps.
 */
export function sweep(points, profile, { closed = false, crease = 0.5, mitreLine = 0, frame = null, alphas = null } = {}) {
  const origin = frame?.origin ?? new THREE.Vector3()
  const ax = frame?.ax ?? new THREE.Vector3(1, 0, 0)
  const ay = frame?.ay ?? new THREE.Vector3(0, 1, 0)
  const up = frame?.up ?? new THREE.Vector3(0, 0, 1)

  let pts = points.map(([x, y]) => new THREE.Vector2(x, y))
  pts = pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 1e-6)
  if (closed && pts.length > 2 && pts[0].distanceTo(pts[pts.length - 1]) < 1e-6) pts.pop()
  const dirAt = (list, i) => list[(i + 1) % list.length].clone().sub(list[i]).normalize()
  const turn = (list, i) => {
    const n = list.length
    if (!closed && (i === 0 || i === n - 1)) return 0
    const a = dirAt(list, (i - 1 + n) % n)
    const b = dirAt(list, i % n)
    return Math.acos(Math.max(-1, Math.min(1, a.dot(b))))
  }
  // Mitre hairlines: extra path points a hair either side of each sharp
  // corner, so the darkening stays on the joint.
  const dark = []
  if (mitreLine > 0) {
    const out = []
    const n = pts.length
    pts.forEach((p, i) => {
      if (turn(pts, i) > crease) {
        const prev = pts[(i - 1 + n) % n]
        const next = pts[(i + 1) % n]
        if (p.distanceTo(prev) > 3 * mitreLine) out.push({ p: p.clone().addScaledVector(dirAt(pts, (i - 1 + n) % n), -mitreLine), dark: false })
        out.push({ p, dark: true })
        if (p.distanceTo(next) > 3 * mitreLine) out.push({ p: p.clone().addScaledVector(dirAt(pts, i), mitreLine), dark: false })
      } else out.push({ p, dark: false })
    })
    pts = out.map((o) => o.p)
    out.forEach((o) => dark.push(o.dark))
  }
  const n = pts.length
  const segs = closed ? n : n - 1
  const left = (d) => new THREE.Vector2(-d.y, d.x)
  const segN = Array.from({ length: segs }, (_, s) => left(dirAt(pts, s)))
  const sharp = pts.map((_, i) => turn(pts, i) > crease)
  // Offset direction at each vertex (mitre: scaled so the width holds).
  const miter = pts.map((_, i) => {
    const prev = closed || i > 0 ? segN[(i - 1 + segs) % segs] : null
    const next = closed || i < n - 1 ? segN[i % segs] : null
    if (!prev) return next.clone()
    if (!next) return prev.clone()
    return prev.clone().add(next).divideScalar(1 + prev.dot(next))
  })
  // Shading normal of segment s at its vertex i.
  const shadeN = (s, i) => {
    if (sharp[i]) return segN[s]
    const prev = closed || i > 0 ? segN[(i - 1 + segs) % segs] : null
    const next = closed || i < n - 1 ? segN[i % segs] : null
    if (!prev || !next) return segN[s]
    return prev.clone().add(next).normalize()
  }

  // Profile normals: per segment, averaged across gentle joins. A profile
  // drawn clockwise (p right, d up: up the inner side, over, down the outer
  // side) has the material on its right; one drawn the other way (a cornice:
  // along the soffit, up the face, back over the top) on its left.
  const prof = profile
  let area = 0
  for (let k = 0; k < prof.length; k += 1) {
    const [p0, d0] = prof[k]
    const [p1, d1] = prof[(k + 1) % prof.length]
    area += p0 * d1 - p1 * d0
  }
  const side = area > 0 ? -1 : 1
  const pn = []
  for (let k = 0; k < prof.length - 1; k += 1) {
    const dp = prof[k + 1][0] - prof[k][0]
    const dd = prof[k + 1][1] - prof[k][1]
    const len = Math.hypot(dp, dd) || 1
    pn.push([(-dd / len) * side, (dp / len) * side])
  }
  const profN = (k, end) => {
    // normal of profile segment k at its start (end = 0) or end (end = 1)
    const other = end === 0 ? k - 1 : k + 1
    if (other < 0 || other >= pn.length) return pn[k]
    const a = pn[k]
    const b = pn[other]
    if (a[0] * b[0] + a[1] * b[1] < Math.cos(0.62)) return a // crisp edge
    const x = a[0] + b[0]
    const y = a[1] + b[1]
    const l = Math.hypot(x, y) || 1
    return [x / l, y / l]
  }

  const positions = []
  const normals = []
  const colors = []
  const place = (target, i, j) => {
    const m = miter[i]
    const [p, d] = prof[j]
    return target.copy(origin).addScaledVector(ax, pts[i].x + m.x * p).addScaledVector(ay, pts[i].y + m.y * p).addScaledVector(up, d)
  }
  const normalOf = (target, nIn, [np, nd]) => target.set(0, 0, 0).addScaledVector(ax, nIn.x * np).addScaledVector(ay, nIn.y * np).addScaledVector(up, nd).normalize()
  // `alphas` (one per profile point): RGBA colours, black with that alpha.
  const pushVertex = (pos, nor, shade, j = 0) => {
    positions.push(pos.x, pos.y, pos.z)
    normals.push(nor.x, nor.y, nor.z)
    if (alphas) colors.push(0, 0, 0, alphas[j])
    else colors.push(shade, shade, shade)
  }
  const quad = (v) => {
    // v: four [pos, normal, shade] in order a0 a1 b0 b1; wound to face its normal.
    const [a0, a1, b0, b1] = v
    tmpA.subVectors(a1[0], a0[0])
    tmpB.subVectors(b0[0], a0[0])
    tmpN.crossVectors(tmpA, tmpB)
    // (a0, a1, b0) is front-facing when its geometric normal agrees.
    const flip = tmpN.dot(a0[1]) + tmpN.dot(b1[1]) < 0
    const tris = flip ? [a0, b0, a1, a1, b0, b1] : [a0, a1, b0, b0, a1, b1]
    tris.forEach(([pos, nor, shade, j]) => pushVertex(pos, nor, shade, j))
  }
  for (let s = 0; s < segs; s += 1) {
    const a = s
    const b = (s + 1) % n
    const na = shadeN(s, a)
    const nb = shadeN(s, b)
    const sa = dark[a] ? 0.55 : 1
    const sb = dark[b] ? 0.55 : 1
    for (let k = 0; k < prof.length - 1; k += 1) {
      const n0 = profN(k, 0)
      const n1 = profN(k, 1)
      quad([
        [place(new THREE.Vector3(), a, k), normalOf(new THREE.Vector3(), na, n0), sa, k],
        [place(new THREE.Vector3(), a, k + 1), normalOf(new THREE.Vector3(), na, n1), sa, k + 1],
        [place(new THREE.Vector3(), b, k), normalOf(new THREE.Vector3(), nb, n0), sb, k],
        [place(new THREE.Vector3(), b, k + 1), normalOf(new THREE.Vector3(), nb, n1), sb, k + 1],
      ])
    }
  }
  // End caps on open paths: the profile's outline, facing along the path.
  if (!closed && !alphas) {
    const contour = prof.map(([p, d]) => new THREE.Vector2(p, d))
    const tris = THREE.ShapeUtils.triangulateShape(contour, [])
    ;[[0, -1], [n - 1, 1]].forEach(([i, sign]) => {
      const t = dirAt(pts, Math.min(i, n - 2)).multiplyScalar(sign)
      const nor = new THREE.Vector3().addScaledVector(ax, t.x).addScaledVector(ay, t.y).normalize()
      tris.forEach((tri) => {
        const vs = tri.map((j) => place(new THREE.Vector3(), i, j))
        tmpA.subVectors(vs[1], vs[0])
        tmpB.subVectors(vs[2], vs[0])
        tmpN.crossVectors(tmpA, tmpB)
        const order = tmpN.dot(nor) < 0 ? [0, 2, 1] : [0, 1, 2]
        order.forEach((o) => pushVertex(vs[o], nor, 1))
      })
    })
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, alphas ? 4 : 3))
  return geometry
}

/**
 * A soft contact shade along a path, on the surface it runs over: a ribbon
 * from p = from to p = to (metres along the left normal), black, its alpha
 * falling from `alpha` at `from` to 0 at `to` (RGBA vertex colours).
 */
export function shadeRibbon(points, from, to, alpha, { closed = false, lift = 0.0003, frame = null } = {}) {
  // Profile drawn towards +p, so the strip faces out of the surface.
  const [profile, alphas] = to > from ? [[[from, lift], [to, lift]], [alpha, 0]] : [[[to, lift], [from, lift]], [0, alpha]]
  return sweep(points, profile, { closed, crease: 0.5, frame, alphas })
}

// ---- Panels on the leaf -------------------------------------------------------
// panel: { type: 'rect' | 'arch' | 'wave' | 'bar', uv: [x0, y0, x1, y1] (leaf,
// from the top left), profile: 'classic' | 'flat' | 'bead', band (fraction of
// the leaf width), rise (arch/wave: fraction of the leaf height), curve
// ('bell' | 'round'), edges (subset of 'tlbr' for a partial frame), field }.
// `toXY(u, v)` maps a leaf point to the leaf mesh's local x, y (metres).

// The outer edge of a panel as a CCW loop of edges (y up): bottom, right,
// top, left; the top of an arch or wave is a curve.
function panelEdges(panel, toXY, leafWidth, inset = 0) {
  const [u0, v0, u1, v1] = panel.uv
  const [x0, yTop] = toXY(u0, v0)
  const [x1, yBottom] = toXY(u1, v1)
  const [, yRise] = toXY(u0, v0 + (panel.rise ?? 0))
  const rise = yTop - yRise // metres
  const a = x0 + inset
  const b = x1 - inset
  const bottom = yBottom + inset
  const top = yTop - inset
  const cx = (x0 + x1) / 2
  const hw = (x1 - x0) / 2
  let curve
  const steps = 48
  if (panel.type === 'arch' && panel.curve === 'round') {
    // circular arc through the corners (a, top - rise) and the crown (cx, top)
    const h = rise
    const half = (b - a) / 2
    const r = (half * half + h * h) / (2 * h)
    const cy = top - r
    curve = Array.from({ length: steps + 1 }, (_, i) => {
      const x = b - ((b - a) * i) / steps
      return [x, cy + Math.sqrt(Math.max(0, r * r - (x - cx) ** 2))]
    })
  } else if (panel.type === 'arch' || panel.type === 'wave') {
    curve = Array.from({ length: steps + 1 }, (_, i) => {
      const x = b - ((b - a) * i) / steps
      const s = Math.max(-1, Math.min(1, (x - cx) / hw))
      const bell = (1 - Math.cos(Math.PI * s)) / 2 // 0 at the centre, 1 at the corners
      // arch: crown at `top`, corners `rise` lower; wave: ends at `top`,
      // the centre `rise` lower.
      return [x, panel.type === 'arch' ? top - rise * bell : top - rise * (1 - bell)]
    })
  } else {
    curve = [[b, top], [a, top]]
  }
  const yAtA = curve[curve.length - 1][1]
  const yAtB = curve[0][1]
  return {
    b: [[a, bottom], [b, bottom]],
    r: [[b, bottom], [b, yAtB]],
    t: curve,
    l: [[a, yAtA], [a, bottom]],
    leafWidth,
  }
}

// Path of a panel (optionally only some edges, in loop order).
function panelPath(panel, toXY, leafWidth, inset = 0) {
  const edges = panelEdges(panel, toXY, leafWidth, inset)
  const want = panel.edges ?? 'tlbr'
  const order = ['b', 'r', 't', 'l']
  if (order.every((e) => want.includes(e))) {
    const pts = []
    order.forEach((e) => edges[e].forEach((p, i) => (i > 0 || pts.length === 0 ? pts.push(p) : null)))
    return { points: pts, closed: true }
  }
  // Start right after a missing edge so the run is contiguous.
  const start = order.findIndex((e, i) => !want.includes(order[(i + 3) % 4]) && want.includes(e))
  const pts = []
  for (let k = 0; k < 4; k += 1) {
    const e = order[(start + k) % 4]
    if (!want.includes(e)) break
    edges[e].forEach((p, i) => (i > 0 || pts.length === 0 ? pts.push(p) : null))
  }
  return { points: pts, closed: false }
}

/**
 * Geometries for one panel entry: the moulding, the shade ribbons at its
 * feet, and (field: true) a raised field inside it.
 */
export function panelGeometry(panel, toXY, leafWidth) {
  const profileOf = PANEL_PROFILES[panel.profile] ?? PANEL_PROFILES.classic
  const out = { moulding: null, field: null, shades: [] }
  if (panel.type === 'bar') {
    const [u0, v0, u1, v1] = panel.uv
    const [x0, y0] = toXY(u0, v0)
    const [x1, y1] = toXY(u1, v1)
    const horizontal = x1 - x0 >= y0 - y1
    // Along the bottom edge (left to right: inward is up) or the right edge
    // (bottom to top: inward is left).
    const points = horizontal ? [[x0, y1], [x1, y1]] : [[x1, y1], [x1, y0]]
    const width = horizontal ? y0 - y1 : x1 - x0
    out.moulding = sweep(points, profileOf(width), { closed: false })
    out.shades.push(shadeRibbon(points, 0, -0.007, 0.32))
    out.shades.push(shadeRibbon(points.map(([x, y]) => (horizontal ? [x, y + width] : [x - width, y])), 0, 0.007, 0.22))
    return out
  }
  const band = (panel.band ?? 0.035) * leafWidth
  const { points, closed } = panelPath(panel, toXY, leafWidth)
  out.moulding = sweep(points, profileOf(band), { closed })
  out.shades.push(shadeRibbon(points, 0, -0.008, 0.34, { closed })) // outside the outer foot
  out.shades.push(shadeRibbon(panelPath(panel, toXY, leafWidth, band).points, 0, 0.006, 0.24, { closed })) // inside
  if (panel.field) {
    const inner = panelPath({ ...panel, edges: undefined }, toXY, leafWidth, band + 0.004)
    const shape = new THREE.Shape(inner.points.map(([x, y]) => new THREE.Vector2(x, y)))
    const bevel = 0.0022
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.0012, bevelEnabled: true, bevelThickness: 0.0014, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 4 })
    geometry.translate(0, 0, 0.0014) // its back face on the leaf
    out.field = geometry
  }
  return out
}

// ---- Casings --------------------------------------------------------------------
// Each builder returns { group, halfW (outer half-width at the legs), top
// (highest point), plinth (height of the plinth blocks, 0 if none) }.
// W: the opening width (lining to lining), Ho: its height.

const roundedBox = (w, h, d, r = 0.002) => {
  const shape = new THREE.Shape()
  const x = -w / 2 + r
  const y = -h / 2 + r
  const iw = w - 2 * r
  const ih = h - 2 * r
  shape.moveTo(x, y)
  shape.lineTo(x + iw, y)
  shape.lineTo(x + iw, y + ih)
  shape.lineTo(x, y + ih)
  shape.closePath()
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: d - 2 * r, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 2 })
  geometry.translate(0, 0, r) // back face at z = 0
  return geometry
}

function makeAdder(group, solid, swept) {
  return {
    mesh(geometry, x, y, z, material = solid) {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      group.add(mesh)
      return mesh
    },
    sweep(points, profile, options) {
      return this.mesh(sweep(points, profile, options), 0, 0, 0, swept)
    },
  }
}

// Frame for a horizontal sweep (cornices): path (x, z) in the plane y = h,
// the profile's d is up.
const horizontalFrame = (h) => ({ origin: new THREE.Vector3(0, h, 0), ax: new THREE.Vector3(1, 0, 0), ay: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) })

// The U path round the opening, from `from` up the left leg, across the
// head and down the right leg (outward = the path's left).
const uPath = (W, Ho, from = 0, inset = 0) => [[-W / 2 - inset, from], [-W / 2 - inset, Ho + inset], [W / 2 + inset, Ho + inset], [W / 2 + inset, from]]

function mitredCasing(group, add, W, Ho, profile, { plinth }) {
  const width = profile[profile.length - 1][0]
  const depth = Math.max(...profile.map((p) => p[1]))
  const base = plinth ? plinth.h : 0
  add.sweep(uPath(W, Ho, base), profile, { closed: false, mitreLine: 0.0025 })
  if (plinth) {
    ;[-1, 1].forEach((side) => {
      add.mesh(roundedBox(width + 0.01, plinth.h, depth + 0.006), side * (W / 2 + width / 2), plinth.h / 2, 0)
    })
  }
  return { halfW: W / 2 + width + (plinth ? 0.005 : 0), top: Ho + width, depth, width }
}

export function buildCasing(style, { W, Ho, solid, swept }) {
  const group = new THREE.Group()
  const add = makeAdder(group, solid, swept)

  if (style === 'flat') {
    const r = mitredCasing(group, add, W, Ho, flatCasing(), { plinth: null })
    return { group, halfW: r.halfW, top: r.top, plinth: 0 }
  }

  if (style === 'classic-blocks') {
    // Reeded legs and head butting into square corner blocks (a raised
    // square on each), on plinth blocks.
    const profile = reededCasing()
    const width = mm(85)
    const plinthH = 0.22
    const block = width + 0.01
    add.sweep([[-W / 2, plinthH], [-W / 2, Ho]], profile, { closed: false })
    add.sweep([[W / 2, Ho], [W / 2, plinthH]], profile, { closed: false })
    add.sweep([[-W / 2, Ho], [W / 2, Ho]], profile, { closed: false })
    ;[-1, 1].forEach((side) => {
      const cx = side * (W / 2 + width / 2)
      add.mesh(roundedBox(block, block, 0.024), cx, Ho + width / 2, 0)
      add.sweep(
        [[-0.026, -0.026], [0.026, -0.026], [0.026, 0.026], [-0.026, 0.026]].map(([x, y]) => [cx + x, Ho + width / 2 + y]),
        flatMoulding(0.008).map(([p, d]) => [p, d * 0.9]),
        { closed: true, frame: { origin: new THREE.Vector3(0, 0, 0.024) } },
      )
      add.mesh(roundedBox(width + 0.012, plinthH, 0.026), cx, plinthH / 2, 0)
    })
    return { group, halfW: W / 2 + width + 0.006, top: Ho + width + 0.005, plinth: plinthH }
  }

  if (style === 'classic' || style === 'classic-cap') {
    const r = mitredCasing(group, add, W, Ho, classicCasing(), { plinth: { h: 0.18 } })
    let top = r.top
    if (style === 'classic-cap') {
      // A small cornice cap on the head, returned to the wall at both ends.
      const hw = W / 2 + r.width + 0.008
      const D = r.depth + 0.004
      const h0 = Ho + r.width
      add.mesh(roundedBox(2 * hw, mm(34), D), 0, h0 + mm(17), 0) // core
      add.sweep([[-hw, 0], [-hw, D], [hw, D], [hw, 0]], capCornice(), { closed: false, mitreLine: 0.002, frame: horizontalFrame(h0) })
      top = h0 + mm(34)
    }
    return { group, halfW: r.halfW, top, plinth: 0.18 }
  }

  // 'pilaster-crown' (Knyaz): a narrow architrave bead round the opening,
  // fluted pilasters on tall plinths, scrolled consoles under abacus blocks,
  // rosette blocks either side of a plain frieze, a stepped crown cornice
  // returned to the wall. Proportions measured off the Knyaz photo.
  const bead = beadCasing()
  const beadW = mm(27)
  add.sweep(uPath(W, Ho, 0), bead, { closed: false, mitreLine: 0.002 })
  const pw = 0.15 // pilaster width
  const pd = 0.03 // pilaster depth
  const plinthH = 0.265
  const consoleBottom = 2.0
  const abacus = [Ho + 0.042, Ho + 0.082]
  const friezeTop = abacus[1] + 0.2
  const corniceH = mm(130)
  ;[-1, 1].forEach((side) => {
    const cx = side * (W / 2 + beadW + pw / 2)
    // Plinth: a block with a cap and a sunk panel.
    add.mesh(roundedBox(pw + 0.012, plinthH - 0.02, pd + 0.008, 0.003), cx, (plinthH - 0.02) / 2, 0)
    add.mesh(roundedBox(pw + 0.02, 0.02, pd + 0.014, 0.003), cx, plinthH - 0.01, 0)
    add.sweep(
      [[-0.05, 0.03], [0.05, 0.03], [0.05, plinthH - 0.06], [-0.05, plinthH - 0.06]].map(([x, y]) => [cx + x, y]),
      flatMoulding(0.007),
      { closed: true, frame: { origin: new THREE.Vector3(0, 0, pd + 0.008) } },
    )
    // Shaft: plain, fluted, plain.
    const flutedFrom = plinthH + 0.13
    const flutedTo = consoleBottom - 0.02
    add.mesh(roundedBox(pw, flutedFrom - plinthH, pd, 0.002), cx, (plinthH + flutedFrom) / 2, 0)
    add.mesh(roundedBox(pw, abacus[0] - flutedTo, pd, 0.002), cx, (flutedTo + abacus[0]) / 2, 0)
    const section = new THREE.Shape()
    const half = pw / 2
    section.moveTo(-half, 0)
    section.lineTo(-half, pd - 0.002)
    section.quadraticCurveTo(-half, pd, -half + 0.002, pd)
    ;[-0.036, 0, 0.036].forEach((fx) => {
      section.lineTo(fx - 0.006, pd)
      section.absarc(fx, pd + 0.0015, 0.0062, Math.PI + 0.24, -0.24, false) // a flute
    })
    section.lineTo(half - 0.002, pd)
    section.quadraticCurveTo(half, pd, half, pd - 0.002)
    section.lineTo(half, 0)
    section.closePath()
    const shaft = new THREE.ExtrudeGeometry(section, { depth: flutedTo - flutedFrom, bevelEnabled: false, curveSegments: 8 })
    // Section in (x, z), extruded along y: turned about x, the section's
    // depth faces the room and the extrusion runs down from flutedTo.
    shaft.rotateX(Math.PI / 2)
    add.mesh(shaft, cx, flutedTo, 0)
    // Console: a scrolled bracket in side view, extruded across.
    const sideView = new THREE.Shape()
    sideView.moveTo(0, consoleBottom)
    sideView.bezierCurveTo(0.012, consoleBottom + 0.01, 0.024, consoleBottom + 0.05, 0.03, consoleBottom + 0.12)
    sideView.quadraticCurveTo(0.034, consoleBottom + 0.19, 0.04, abacus[0] - 0.028)
    sideView.lineTo(0.046, abacus[0] - 0.028)
    sideView.lineTo(0.046, abacus[0])
    sideView.lineTo(0, abacus[0])
    sideView.closePath()
    const consoleW = 0.12
    const bracket = new THREE.ExtrudeGeometry(sideView, { depth: consoleW - 0.004, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 10 })
    // shape (z, y) extruded along x: rotate y by -90 maps shape x to world z.
    bracket.rotateY(-Math.PI / 2)
    add.mesh(bracket, cx + consoleW / 2 - 0.002, 0, pd)
    // Volute roll across the capital.
    const roll = new THREE.CylinderGeometry(0.011, 0.011, consoleW + 0.008, 20)
    roll.rotateZ(Math.PI / 2)
    add.mesh(roll, cx, abacus[0] - 0.016, pd + 0.04)
    // Abacus block and the rosette block over it.
    add.mesh(roundedBox(pw + 0.03, abacus[1] - abacus[0], pd + 0.026, 0.003), cx, (abacus[0] + abacus[1]) / 2, 0)
    add.mesh(roundedBox(pw, friezeTop - abacus[1], pd + 0.006, 0.002), cx, (abacus[1] + friezeTop) / 2, 0)
    const rosette = new THREE.LatheGeometry(
      [[0.047, 0], [0.047, 0.003], [0.042, 0.007], [0.036, 0.008], [0.03, 0.006], [0.024, 0.009], [0.016, 0.013], [0.008, 0.015], [0, 0.016]].map(([x, y]) => new THREE.Vector2(x, y)),
      32,
    )
    rosette.rotateX(Math.PI / 2)
    add.mesh(rosette, cx, (abacus[1] + friezeTop) / 2, pd + 0.006)
  })
  // Head: architrave band and fillet across, then the frieze board.
  const inner = W / 2 + beadW
  add.mesh(roundedBox(2 * inner, abacus[0] - Ho - beadW + 0.002, 0.018), 0, (Ho + beadW + abacus[0]) / 2, 0)
  add.mesh(roundedBox(2 * inner, abacus[1] - abacus[0], 0.03, 0.003), 0, (abacus[0] + abacus[1]) / 2, 0)
  add.mesh(roundedBox(2 * inner, friezeTop - abacus[1], 0.024), 0, (abacus[1] + friezeTop) / 2, 0)
  // Crown cornice over everything, returned to the wall.
  const D = pd + 0.012
  const hw = W / 2 + beadW + pw + 0.008
  add.mesh(roundedBox(2 * hw, mm(12), D), 0, friezeTop + mm(6), 0) // bed
  add.sweep([[-hw, 0], [-hw, D], [hw, D], [hw, 0]], crownCornice(), { closed: false, mitreLine: 0.003, frame: horizontalFrame(friezeTop) })
  add.mesh(roundedBox(2 * hw + 0.1, mm(4), D + 0.05), 0, friezeTop + corniceH - mm(2), 0) // top of the cap
  return { group, halfW: W / 2 + beadW + pw + 0.01, top: friezeTop + corniceH, plinth: plinthH, crownW: hw + mm(56) }
}
