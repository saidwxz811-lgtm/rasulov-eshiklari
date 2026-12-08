// Real-time 3D door scene (three.js) for page transitions.
//
// The scene continues the room of the product photos: warm plaster wall with
// a white skirting, chevron oak parquet, warm ceiling downlights washing the
// wall, a raking key light from the side. Wall and floor are drawn in code (no
// texture files). The leaf is the product itself: its photo (leaf only,
// delit) with normal, roughness/metal and cavity maps built by
// scripts/build-door-fx.mjs, under a lacquer clearcoat. Over the photo stand
// real mouldings swept along the photo's own panel lines, raised fields, and
// on carved models the carving itself, displaced from a height map; the
// casing is the product's own style (doorParts.js). Real hardware is built
// over the handle drawn in the photo (rose or backplate, key plate, swept
// lever; gold, black or chrome). The door hangs on hinges opposite its handle
// (two-leaf doors on both outer edges); the lever is pressed, the leaf swings
// away into warm hazy light, and the camera walks through into the next page.
//
// The canvas is never blended over a page: a solid veil in the wall colour
// covers the page first, the canvas is switched on under it, and the door
// comes out of that colour; at the end a flood covers the canvas before it is
// switched off.
//
// One renderer and one scene, built once. Every leaf shares one material
// (only its textures change) and all hardware shares one program, so no
// shader is ever compiled mid-transition. All timings come from
// src/motion/tokens.ts. Loaded lazily after the intro.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import manifest from './doorFx.manifest.json'
import { buildCasing, panelGeometry } from './doorParts.js'
import { DOOR_MOTION, DOOR_TIMELINE, ease, progress } from '../motion/tokens'

const H = 2.2 // leaf height (m)
const LEAF_H = H - 0.004 // the leaf itself, with a hair of clearance
const T = 0.3 // wall thickness
const LEAF_D = 0.045 // leaf thickness
const LEAF_FRONT = -0.002 // z of the leaf's front face, just behind the wall face
const LINING = 0.028
const STOP_W = 0.012 // door stop overlap: no light ever leaks round a shut leaf
const STOP_D = 0.006
const CEILING = 2.9
const WALL_W = 16
const WALL_H = CEILING + 0.2
const WARM = '#ffe9cc'
const TEX = '/images/doors/maps/'
const TIER_KEY = 'door-fx-tier'

const lerp = (a, b, t) => a + (b - a) * t
const deg = THREE.MathUtils.degToRad

function canvasTexture(width, height, draw, srgb = false) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d'), width, height)
  const texture = new THREE.CanvasTexture(canvas)
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

// Alpha texture drawn per pixel: f(u, v) in 0..1.
function alphaTexture(width, height, f) {
  return canvasTexture(width, height, (ctx) => {
    const image = ctx.createImageData(width, height)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const a = Math.round(Math.max(0, Math.min(1, f((x + 0.5) / width, (y + 0.5) / height))) * 255)
        const i = (y * width + x) * 4
        // alphaMap reads the green channel: store the value in RGB, opaque.
        image.data[i] = image.data[i + 1] = image.data[i + 2] = a
        image.data[i + 3] = 255
      }
    }
    ctx.putImageData(image, 0, 0)
  })
}
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// Light spilling from the doorway across the floor: widens with distance,
// soft on every edge (no hard trapezoid), fading away from the door.
const poolAlpha = () =>
  alphaTexture(96, 128, (u, v) => {
    const half = 0.18 + 0.3 * v // the beam widens as it travels
    const across = 1 - smooth(half * 0.55, half, Math.abs(u - 0.5))
    const along = (1 - smooth(0.05, 1, v)) * smooth(0, 0.05, v)
    return across * along ** 1.4
  })

// Soft glow (haze in the doorway, downlight bloom).
const glowAlpha = () =>
  alphaTexture(64, 64, (u, v) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2
    return (1 - smooth(0, 1, r)) ** 2
  })

// Dark gradient for contact shadows and corner occlusion (dark at v = 0).
const shadeAlpha = () => alphaTexture(4, 64, (u, v) => (1 - v) ** 2)

// Beyond the door there is no room to see, only warm light: a sky-like
// gradient on a sphere (no edges, no corners) and a floor that fades into it.
const HAZE_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`
const HAZE_FRAGMENT = /* glsl */ `
varying vec3 vDir;
uniform vec3 uLow;
uniform vec3 uHigh;
uniform vec3 uGlow;
void main() {
  float horizon = pow(1.0 - abs(vDir.y), 2.2);
  float ahead = clamp(-vDir.z, 0.0, 1.0);
  vec3 color = mix(uLow, uHigh, horizon);
  color = mix(color, uGlow, pow(horizon, 6.0) * ahead);
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`

// Soft light shaft out of the doorway: sheets (sides and top of a frustum)
// lit additively, fading along their length and when seen edge-on.
const BEAM_VERTEX = /* glsl */ `
varying vec2 vUv;
varying float vFacing;
varying float vNear;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * normal);
  vec3 toCamera = cameraPosition - world.xyz;
  vFacing = abs(dot(n, normalize(toCamera)));
  vNear = length(toCamera);
  gl_Position = projectionMatrix * viewMatrix * world;
}`
const BEAM_FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying float vFacing;
varying float vNear;
uniform vec3 uColor;
uniform float uStrength;
void main() {
  float along = pow(1.0 - vUv.y, 2.0) * smoothstep(0.0, 0.08, vUv.y);
  float across = smoothstep(0.0, 0.45, vUv.x) * smoothstep(1.0, 0.55, vUv.x);
  // Never a sheet right in front of the lens.
  float near = smoothstep(0.7, 1.8, vNear);
  float a = uStrength * along * across * pow(vFacing, 1.2) * near;
  gl_FragColor = vec4(uColor * a, 1.0);
  #include <colorspace_fragment>
}`

// ---- Procedural room textures (drawn in code, no files) --------------------
function mulberry32(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const hash = (n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

// Value noise on a lattice that repeats every `period` cells (<= 256), so the
// textures tile without seams.
function tileNoise(seed) {
  const rand = mulberry32(seed)
  const table = new Float32Array(256 * 256)
  for (let i = 0; i < table.length; i += 1) table[i] = rand()
  return (x, y, period) => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    let fx = x - xi
    let fy = y - yi
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    const x0 = ((xi % period) + period) % period
    const y0 = ((yi % period) + period) % period
    const x1 = (x0 + 1) % period
    const y1 = (y0 + 1) % period
    const a = table[(y0 << 8) | x0]
    const b = table[(y0 << 8) | x1]
    const c = table[(y1 << 8) | x0]
    const d = table[(y1 << 8) | x1]
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
  }
}
// Fractal sum over a 0..1 tile: `base` cells across, doubling per octave.
function fbm(noise, u, v, base, octaves) {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let f = base
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * noise(u * f, v * f, f)
    norm += amp
    amp *= 0.5
    f *= 2
  }
  return sum / norm
}

function dataTexture(data, size, srgb = false) {
  const texture = new THREE.DataTexture(data, size, size)
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true
  return texture
}

// Tangent-space normal map (+y up) from a tileable height field (rows up).
function normalData(height, size, strength) {
  const out = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    const row = y * size
    const up = ((y + 1) % size) * size
    const down = ((y - 1 + size) % size) * size
    for (let x = 0; x < size; x += 1) {
      const nx = -(height[row + ((x + 1) % size)] - height[row + ((x - 1 + size) % size)]) * strength
      const ny = -(height[up + x] - height[down + x]) * strength
      const inv = 1 / Math.hypot(nx, ny, 1)
      const i = (row + x) * 4
      out[i] = (nx * inv * 0.5 + 0.5) * 255
      out[i + 1] = (ny * inv * 0.5 + 0.5) * 255
      out[i + 2] = (inv * 0.5 + 0.5) * 255
      out[i + 3] = 255
    }
  }
  return out
}

// Smooth warm plaster: broad soft clouds and a fine trowelled grain, no
// lines or stripes. One tile is 1.5 m of wall.
function plasterTextures() {
  const S = 256
  const noise = tileNoise(7)
  const albedo = new Uint8Array(S * S * 4)
  const height = new Float32Array(S * S)
  for (let y = 0; y < S; y += 1) {
    for (let x = 0; x < S; x += 1) {
      const u = x / S
      const v = y / S
      const broad = fbm(noise, u, v, 3, 4)
      const fine = fbm(noise, u + 0.31, v + 0.17, 12, 2)
      const i = y * S + x
      height[i] = broad + fine * 0.5
      const tone = 1 + (broad - 0.5) * 0.08 + (fine - 0.5) * 0.03
      albedo[i * 4] = Math.min(255, 232 * tone)
      albedo[i * 4 + 1] = Math.min(255, 213 * tone)
      albedo[i * 4 + 2] = Math.min(255, 188 * tone)
      albedo[i * 4 + 3] = 255
    }
  }
  return { map: dataTexture(albedo, S, true), normal: dataTexture(normalData(height, S, 0.35), S) }
}

// Chevron oak parquet: columns of 42 cm planks laid at 45 degrees, each plank
// its own tone and grain, fine bevelled joints. One tile is 1.2 m of floor;
// returns albedo, normal and roughness (G) maps.
function parquetTextures() {
  const S = 512
  const TILE = 1.2
  const COL = 0.3 // column width: the plank ends meet on its edges
  const PITCH = 0.1 // plank pitch along a column (7 cm wide planks)
  const noise = tileNoise(11)
  const albedo = new Uint8Array(S * S * 4)
  const rough = new Uint8Array(S * S * 4)
  const height = new Float32Array(S * S)
  for (let y = 0; y < S; y += 1) {
    for (let x = 0; x < S; x += 1) {
      const wx = ((x + 0.5) / S) * TILE
      const wy = ((y + 0.5) / S) * TILE
      const k = Math.floor(wx / COL)
      const lx = wx - k * COL
      const along = k % 2 === 0 ? lx : COL - lx // along the plank (its axis is diagonal)
      const t = (wy + along) / PITCH
      const j = Math.floor(t)
      const fy = t - j // across the plank
      const id = (k % 4) * 16 + (((j % 12) + 12) % 12)
      const r1 = hash(id)
      const r2 = hash(id + 57)
      const side = Math.min(fy, 1 - fy) * PITCH * Math.SQRT1_2
      const end = Math.min(lx, COL - lx)
      const joint = 1 - smooth(0.0003, 0.0026, Math.min(side, end))
      const grain = noise(along * 4 + r1 * 60, fy * 6 + r2 * 60, 256)
      const streak = noise(along * 1.2 + r2 * 40, fy * 22 + r1 * 80, 256)
      const tone = (0.84 + r1 * 0.24) * (0.92 + grain * 0.12) * (0.95 + streak * 0.07) * (1 - joint * 0.45)
      const i = (y * S + x) * 4
      albedo[i] = Math.min(255, 186 * tone)
      albedo[i + 1] = Math.min(255, 142 * tone)
      albedo[i + 2] = Math.min(255, 100 * tone)
      albedo[i + 3] = 255
      rough[i + 1] = (0.34 + r2 * 0.08 + joint * 0.45) * 255
      rough[i + 3] = 255
      height[y * S + x] = -joint + (streak - 0.5) * 0.06
    }
  }
  return {
    map: dataTexture(albedo, S, true),
    normal: dataTexture(normalData(height, S, 0.9), S),
    rough: dataTexture(rough, S),
  }
}

function pickTier() {
  try {
    const saved = window.localStorage.getItem(TIER_KEY)
    if (saved === 'low' || saved === 'high') return saved
  } catch {
    // storage blocked: decide from the device
  }
  const mobile = Math.min(window.innerWidth, window.innerHeight) < 768
  const cores = navigator.hardwareConcurrency || 4
  const memory = navigator.deviceMemory || 4
  return mobile && (cores <= 4 || memory <= 2) ? 'low' : 'high'
}

// Skirting profile: depth d from the wall, height h; flat board, moulded top.
function skirtingProfile(map) {
  const s = new THREE.Shape()
  const h = 0.12
  const d = 0.013
  const at = (dd, hh) => map(dd, hh)
  s.moveTo(...at(0, 0))
  s.lineTo(...at(d, 0))
  s.lineTo(...at(d, h * 0.72))
  s.quadraticCurveTo(...at(d, h * 0.8), ...at(d * 0.65, h * 0.84))
  s.quadraticCurveTo(...at(d * 0.45, h * 0.92), ...at(d * 0.5, h))
  s.lineTo(...at(0, h))
  s.closePath()
  return s
}

// ---- Door hardware geometry ------------------------------------------------
// A rounded rectangle centred on the origin.
function roundedRect(w, h, radius) {
  const r = Math.max(0, Math.min(radius, w / 2 - 1e-5, h / 2 - 1e-5))
  const x = -w / 2
  const y = -h / 2
  const s = new THREE.Shape()
  s.moveTo(x + r, y)
  s.lineTo(x + w - r, y)
  s.quadraticCurveTo(x + w, y, x + w, y + r)
  s.lineTo(x + w, y + h - r)
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  s.lineTo(x + r, y + h)
  s.quadraticCurveTo(x, y + h, x, y + h - r)
  s.lineTo(x, y + r)
  s.quadraticCurveTo(x, y, x + r, y)
  return s
}

// A flat plate (square rose, backplate, key plate) with a soft bevelled
// edge; its back face lies at z = 0.
function plateGeometry(w, h, radius, depth) {
  const bevel = Math.min(0.0018, depth * 0.35)
  const geometry = new THREE.ExtrudeGeometry(roundedRect(w - 2 * bevel, h - 2 * bevel, radius - bevel), {
    depth: depth - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 8,
  })
  geometry.translate(0, 0, bevel)
  return geometry
}

// A round rose: a low dome turned on the lathe, its axis along z.
function roseGeometry(radius, depth) {
  const points = [
    [radius, 0],
    [radius, depth * 0.25],
    [radius * 0.97, depth * 0.55],
    [radius * 0.86, depth * 0.85],
    [radius * 0.6, depth],
    [0, depth],
  ].map(([x, y]) => new THREE.Vector2(x, y))
  const geometry = new THREE.LatheGeometry(points, 40)
  geometry.rotateX(Math.PI / 2)
  return geometry
}

// A keyhole cut: round top, tapered slot (drawn just in front of a plate).
function keyholeGeometry() {
  const s = new THREE.Shape()
  s.moveTo(-0.0012, -0.0085)
  s.lineTo(0.0012, -0.0085)
  s.lineTo(0.0017, -0.0011)
  s.absarc(0, 0.0015, 0.0031, -1, Math.PI + 1, false)
  s.closePath()
  return new THREE.ShapeGeometry(s, 12)
}

// A lever: a section swept along a path that lies in the xz plane (out of the
// rose, then along the leaf), closed by a domed tip. `a`: half the section
// across the path, `b`: half its height; `power` 2 = oval, 4 = squarish.
function leverGeometry(points, a, b, power) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal')
  const steps = 48
  const sides = 20
  const rings = []
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    rings.push({ p: curve.getPointAt(t), tg: curve.getTangentAt(t), scale: 1, tilt: 0 })
  }
  const last = rings[rings.length - 1]
  const tip = Math.min(a, b)
  for (let k = 1; k <= 6; k += 1) {
    const phi = (k / 6) * (Math.PI / 2)
    rings.push({ p: last.p.clone().addScaledVector(last.tg, tip * Math.sin(phi)), tg: last.tg, scale: Math.max(1e-4, Math.cos(phi)), tilt: phi })
  }
  const up = new THREE.Vector3(0, 1, 0)
  const side = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const positions = []
  const normals = []
  const e = 2 / power
  rings.forEach(({ p, tg, scale, tilt }) => {
    side.crossVectors(up, tg).normalize()
    for (let j = 0; j <= sides; j += 1) {
      const theta = (j / sides) * Math.PI * 2
      const c = Math.cos(theta)
      const s = Math.sin(theta)
      const x = a * scale * Math.sign(c) * Math.abs(c) ** e
      const y = b * scale * Math.sign(s) * Math.abs(s) ** e
      positions.push(p.x + side.x * x, p.y + y, p.z + side.z * x)
      const nx = (Math.sign(c) * Math.abs(c) ** (2 - e)) / a
      const ny = (Math.sign(s) * Math.abs(s) ** (2 - e)) / b
      normal.set(side.x * nx, ny, side.z * nx).normalize().multiplyScalar(Math.cos(tilt)).addScaledVector(tg, Math.sin(tilt)).normalize()
      normals.push(normal.x, normal.y, normal.z)
    }
  })
  const index = []
  for (let i = 0; i < rings.length - 1; i += 1) {
    for (let j = 0; j < sides; j += 1) {
      const p0 = i * (sides + 1) + j
      const p1 = p0 + sides + 1
      index.push(p0, p0 + 1, p1, p1, p0 + 1, p1 + 1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setIndex(index)
  return geometry
}

// `layers`: the DOM layers over the canvas host: `veil` (solid wall colour:
// covers the page before the canvas is shown), `iris` (the same colour at the
// edges only: the door opens out of it), `flood` (the light beyond: covers the
// canvas before it is hidden).
export function createDoorStage(canvas, host, layers) {
  const { flood, veil, iris } = layers
  const mobile = Math.min(window.innerWidth, window.innerHeight) < 768
  let tier = pickTier()
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  const maxRatio = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 1.75)
  let pixelRatio = tier === 'low' ? Math.min(1, maxRatio) : maxRatio
  renderer.setPixelRatio(pixelRatio)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  // Lacquered white peaks at ~0.85 of full scale (no burnt whites).
  renderer.toneMappingExposure = 1.0
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  // Shadow maps are redrawn only when a caster moves (see pose): the camera
  // alone moving changes nothing in them.
  renderer.shadowMap.autoUpdate = false
  let shadowState = ''
  host.dataset.tier = tier

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#2a2119')
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04)
  scene.environment = envTarget.texture
  scene.environmentIntensity = 0.28
  pmrem.dispose()

  const camera = new THREE.PerspectiveCamera(DOOR_MOTION.fovFrom, 1, 0.04, 60)
  const disposables = [envTarget]
  const keep = (item) => {
    disposables.push(item)
    return item
  }

  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const loader = new THREE.TextureLoader()
  const tile = (texture, repeatX, repeatY) => {
    texture.repeat.set(repeatX, repeatY)
    texture.anisotropy = anisotropy
    return keep(texture)
  }

  // ---- Room in front of the door -------------------------------------------
  // Chevron oak parquet, satin finish (drawn in code).
  const floorSize = [14, 10]
  const parquet = parquetTextures()
  const floorRepeat = [floorSize[0] / 1.2, floorSize[1] / 1.2]
  const floorMat = keep(new THREE.MeshStandardMaterial({
    map: tile(parquet.map, ...floorRepeat),
    normalMap: tile(parquet.normal, ...floorRepeat),
    roughnessMap: tile(parquet.rough, ...floorRepeat),
    roughness: 1, // x the map: ~0.38 on the planks, matt in the joints
    metalness: 0,
  }))
  floorMat.normalScale.set(0.8, 0.8)
  const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(...floorSize)), floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.position.z = floorSize[1] / 2
  floor.receiveShadow = true
  scene.add(floor)

  // Warm smooth plaster (drawn in code), the photos' beige.
  const plaster = plasterTextures()
  const wallMat = keep(new THREE.MeshStandardMaterial({
    map: tile(plaster.map, 1 / 1.5, 1 / 1.5),
    normalMap: tile(plaster.normal, 1 / 1.5, 1 / 1.5),
    roughness: 0.9,
  }))
  wallMat.normalScale.set(0.4, 0.4)

  // The ceiling reads light, as in the photos (lit by the room, not modelled).
  const ceiling = new THREE.Mesh(keep(new THREE.PlaneGeometry(WALL_W, 10)), keep(new THREE.MeshStandardMaterial({ color: '#efe6da', roughness: 0.9, emissive: '#b8aa98', emissiveIntensity: 0.55 })))
  ceiling.rotation.x = Math.PI / 2
  ceiling.position.set(0, CEILING, 5)
  scene.add(ceiling)

  // ---- Beyond the door: warm light haze, no room to read -------------------
  const linear = (hex) => new THREE.Color(hex)
  const hazeRoomMat = keep(new THREE.ShaderMaterial({
    vertexShader: HAZE_VERTEX,
    fragmentShader: HAZE_FRAGMENT,
    uniforms: { uLow: { value: linear('#e4d6c2') }, uHigh: { value: linear('#f2e9dc') }, uGlow: { value: linear('#f8f1e6') } },
    side: THREE.BackSide,
    depthWrite: false,
  }))
  const hazeRoom = new THREE.Mesh(keep(new THREE.SphereGeometry(5.5, 32, 16)), hazeRoomMat)
  hazeRoom.position.set(0, 1.2, -T - 6)
  hazeRoom.renderOrder = -1
  scene.add(hazeRoom)
  // The floor beyond the threshold: a warm light tone melting into the haze.
  const farFloorMat = keep(new THREE.MeshBasicMaterial({
    color: '#e0cfb4',
    alphaMap: keep(alphaTexture(4, 64, (u, v) => (1 - smooth(0.0, 0.55, v)) ** 1.5)),
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  }))
  const farFloor = new THREE.Mesh(keep(new THREE.PlaneGeometry(5, 5)), farFloorMat)
  farFloor.rotation.x = -Math.PI / 2
  farFloor.position.set(0, 0.001, -T - 2.5)
  scene.add(farFloor)

  // ---- Lights -------------------------------------------------------------
  // Little flat fill: the door is modelled by the raking key light.
  const hemi = new THREE.HemisphereLight('#fff4e8', '#5a4838', 1.1)
  scene.add(hemi)

  // Ceiling downlights: two wash the wall either side of the door (the
  // scallops of the product photos), one lights the door itself.
  const downlights = [-1, 1].map((side) => {
    const spot = new THREE.SpotLight('#ffe4c4', 0, 7, 0.62, 1, 2)
    spot.position.set(side * 1.3, CEILING - 0.02, 0.32)
    spot.target.position.set(side * 1.3, 0.6, -0.05)
    scene.add(spot, spot.target)
    return spot
  })
  const DOWN_INTENSITY = 12
  // Key light: high on one side, raking across the door at ~33 degrees to
  // the wall, so mouldings and carving throw real shadows. Placed per door
  // (buildDoorway), opposite the camera's side.
  const key = new THREE.SpotLight('#ffecd2', 0, 9, 0.66, 0.7, 2)
  key.position.set(-0.95, 2.85, 1.35)
  key.target.position.set(0.05, 1.3, 0)
  key.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048)
  key.shadow.bias = -0.0002
  key.shadow.normalBias = 0.0035
  key.shadow.radius = 3
  key.shadow.camera.near = 1
  key.shadow.camera.far = 6
  scene.add(key, key.target)
  const KEY_INTENSITY = 22

  // Downlight trims and their bloom (the only bright sources in view).
  const glowTex = keep(glowAlpha())
  const trimMat = keep(new THREE.MeshBasicMaterial({ color: '#fff6e8', toneMapped: false }))
  const bloomMat = keep(new THREE.MeshBasicMaterial({ color: '#ffdcae', alphaMap: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0 }))
  const trimGeo = keep(new THREE.CircleGeometry(0.045, 24))
  const bloomGeo = keep(new THREE.PlaneGeometry(0.7, 0.7))
  ;[[-1.3, 0.32], [1.3, 0.32]].forEach(([x, z]) => {
    const trim = new THREE.Mesh(trimGeo, trimMat)
    trim.rotation.x = Math.PI / 2
    trim.position.set(x, CEILING - 0.002, z)
    const bloom = new THREE.Mesh(bloomGeo, bloomMat)
    bloom.position.set(x, CEILING - 0.03, z + 0.02)
    bloom.renderOrder = 3
    scene.add(trim, bloom)
  })

  // Light from the room beyond: off while the door is shut, it rises as the
  // door opens; the wall and the leaf shape it into a beam on the floor.
  const beam = new THREE.SpotLight(WARM, 0, 16, 0.75, 0.6, 1.6)
  beam.position.set(0, 2.15, -2.2)
  beam.target.position.set(0, 0, 3.5)
  beam.shadow.mapSize.set(mobile ? 512 : 1024, mobile ? 512 : 1024)
  beam.shadow.bias = -0.0004
  beam.shadow.radius = 6
  scene.add(beam, beam.target)
  const BEAM_INTENSITY = 40

  const applyTier = () => {
    const shadows = tier === 'high'
    key.castShadow = shadows
    beam.castShadow = shadows
    host.dataset.tier = tier
  }
  applyTier()

  // Soft light pool on the floor and haze in the doorway (additive).
  const poolMat = keep(new THREE.MeshBasicMaterial({ color: WARM, alphaMap: keep(poolAlpha()), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
  const hazeMat = keep(new THREE.MeshBasicMaterial({ color: WARM, alphaMap: glowTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
  // The light shaft out of the doorway (built per door, see buildDoorway).
  const beamMat = keep(new THREE.ShaderMaterial({
    vertexShader: BEAM_VERTEX,
    fragmentShader: BEAM_FRAGMENT,
    uniforms: { uColor: { value: linear('#ffe6c4') }, uStrength: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }))

  // A little dust, only inside the light shaft, soft and faint (high tier).
  const dustCount = 36
  const dustSeed = new Float32Array(dustCount * 3)
  const random = mulberry32(5)
  for (let i = 0; i < dustSeed.length; i += 1) dustSeed[i] = random()
  const dustGeo = keep(new THREE.BufferGeometry())
  dustGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(dustCount * 3), 3))
  const dustMat = keep(new THREE.PointsMaterial({ color: WARM, size: 0.009, map: glowTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
  const dust = new THREE.Points(dustGeo, dustMat)
  dust.frustumCulled = false
  scene.add(dust)

  // ---- Shared materials ---------------------------------------------------
  const shadeTex = keep(shadeAlpha())
  const contactMat = keep(new THREE.MeshBasicMaterial({ color: '#000', alphaMap: shadeTex, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }))
  // Soft shade on the shut leaf along the stops and the casing; it lifts as
  // the leaf opens.
  const leafShadeMat = keep(contactMat.clone())
  leafShadeMat.opacity = 0
  // Thin dark lines at the feet of mouldings (RGBA vertex colours).
  const footShadeMat = keep(new THREE.MeshBasicMaterial({ color: '#000', vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
  const skirtMat = keep(new THREE.MeshStandardMaterial({ color: '#f3efe8', roughness: 0.42 }))
  const frameMat = keep(new THREE.MeshPhysicalMaterial({ color: '#efeae2', roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 }))
  // Swept casing mouldings: the same paint, mitre joints shaded (vertex colours).
  const casingMat = keep(new THREE.MeshPhysicalMaterial({ color: '#efeae2', roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3, vertexColors: true }))
  const liningMat = keep(new THREE.MeshStandardMaterial({ color: '#efeae2', roughness: 0.5, emissive: '#3a3026' }))
  const edgeMat = keep(new THREE.MeshStandardMaterial({ color: '#efeae2', roughness: 0.5 }))
  const hingeMat = keep(new THREE.MeshStandardMaterial({ color: '#b8925a', roughness: 0.3, metalness: 1 }))

  // Hardware finishes: gold, matt black, chrome, and the dark of a keyhole.
  // They reflect the room environment at full strength (the walls only at a
  // third), so the metal reads as metal.
  const finish = (color, metalness, roughness) =>
    keep(new THREE.MeshStandardMaterial({ color, metalness, roughness, envMap: envTarget.texture, envMapIntensity: 0.85 }))
  const FINISHES = {
    gold: finish('#c39a5e', 1, 0.25),
    black: finish('#1f1e1d', 0.3, 0.55),
    chrome: finish('#d8d8d8', 1, 0.12),
  }
  const keyholeMat = finish('#060504', 0, 0.9)
  const keyholeGeo = keep(keyholeGeometry())

  // Placeholders keep every map slot filled, so swapping textures never
  // changes the shader: flat normal, satin paint, no glass, no metal.
  const pixel = (r, g, b, srgb = false) => {
    const texture = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1)
    if (srgb) texture.colorSpace = THREE.SRGBColorSpace
    texture.needsUpdate = true
    return keep(texture)
  }
  const flatNormal = pixel(128, 128, 255)
  const flatMask = pixel(0, 117, 0)
  const blankAlbedo = pixel(236, 232, 224, true)

  // One lacquered leaf material for every door: photo albedo, normal map,
  // roughness (G) and metalness (B) from the mask map, cavity (A) darkening
  // the hollows, clearcoat on top. The glass (mask R) glows with the room's
  // light as the door opens. Whites are tinted a little warm and grey.
  const LEAF_TINT = new THREE.Color('#c6c3bf')
  const leafMat = keep(new THREE.MeshPhysicalMaterial({
    color: LEAF_TINT,
    map: blankAlbedo,
    normalMap: flatNormal,
    roughnessMap: flatMask,
    metalnessMap: flatMask,
    roughness: 1,
    metalness: 1,
    clearcoat: 0.4,
    clearcoatRoughness: 0.34,
    emissive: new THREE.Color(WARM),
    emissiveIntensity: 0,
  }))
  leafMat.normalScale.set(1.8, 1.8)
  // The 3D lever covers the lever drawn in the photo; while it is pressed
  // down (a few frames), that strip of the leaf, and only it, shows the rows
  // just above and below it instead. The photo itself is never changed.
  const leverBand = {
    uBand: { value: new THREE.Vector4(-1, -1, -1, -1) }, // u0, v0, u1, v1 on the leaf (v up)
    uBandFill: { value: 0 },
    uMapScale: { value: new THREE.Vector2(1, 1) },
    uCavity: { value: 0.85 }, // how much the hollows (mask alpha) darken
  }
  leafMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, leverBand)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLeafUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvLeafUv = uv;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLeafUv;\nuniform vec4 uBand;\nuniform float uBandFill;\nuniform vec2 uMapScale;\nuniform float uCavity;')
      .replace('#include <map_fragment>', `
	vec2 bandIn = step( uBand.xy, vLeafUv ) * step( vLeafUv, uBand.zw );
	float bandMask = uBandFill * bandIn.x * bandIn.y;
	float bandT = clamp( ( vLeafUv.y - uBand.y ) / max( uBand.w - uBand.y, 1e-4 ), 0.0, 1.0 );
	vec2 bandBelow = vec2( 0.0, uBand.y - vLeafUv.y - 0.003 );
	vec2 bandAbove = vec2( 0.0, uBand.w - vLeafUv.y + 0.003 );
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	vec4 bandFill = mix( texture2D( map, vMapUv + bandBelow * uMapScale ), texture2D( map, vMapUv + bandAbove * uMapScale ), bandT );
	diffuseColor *= mix( sampledDiffuseColor, bandFill, bandMask );
	diffuseColor.rgb *= mix( 1.0, texture2D( roughnessMap, vRoughnessMapUv ).a, uCavity * ( 1.0 - bandMask ) );`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
	vec4 bandTexel = mix( texture2D( roughnessMap, vRoughnessMapUv + bandBelow ), texture2D( roughnessMap, vRoughnessMapUv + bandAbove ), bandT );
	roughnessFactor = mix( roughnessFactor, roughness * bandTexel.g, bandMask );
	metalnessFactor = mix( metalnessFactor, metalness * bandTexel.b, bandMask );`)
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN = mix( mapN, vec3( 0.0, 0.0, 1.0 ), bandMask );\n\tmapN.xy *= normalScale;'))
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= texture2D( roughnessMap, vRoughnessMapUv ).r;')
  }
  leafMat.customProgramCacheKey = () => 'door-leaf-3'

  // ---- Door textures (lazy, a small LRU) ----------------------------------
  const doorTextures = new Map() // image -> { albedo, normal, mask, ready, fallback }
  const touch = (image) => {
    const entry = doorTextures.get(image)
    doorTextures.delete(image)
    doorTextures.set(image, entry)
    while (doorTextures.size > 6) {
      const [oldest, old] = doorTextures.entries().next().value
      if (doorway?.image === oldest) break
      ;[old.albedo, old.normal, old.mask, old.fallback].forEach((t) => t?.dispose())
      doorTextures.delete(oldest)
      heightMaps.delete(oldest)
    }
    return entry
  }
  const doorEntry = (image) => manifest[image]
  function texturesFor(image) {
    if (doorTextures.has(image)) return touch(image)
    const info = doorEntry(image)
    const entry = { ready: 0 }
    const done = () => {
      entry.ready += 1
      if (doorway?.image === image) applyDoorTextures(image)
    }
    const load = (name, srgb) => {
      const texture = loader.load(`${TEX}${name}.webp`, () => {
        renderer.initTexture(texture)
        done()
      })
      if (srgb) texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = anisotropy
      return texture
    }
    entry.albedo = load(info.id, true)
    entry.normal = load(`${info.id}-n`)
    entry.mask = load(`${info.id}-m`)
    doorTextures.set(image, entry)
    return touch(image)
  }
  // While the processed maps load, the product photo (already in the cache
  // from the page) is shown cropped to the leaf.
  function fallbackFor(image) {
    const entry = doorTextures.get(image)
    if (!entry.fallback) {
      const [u0, v0, u1, v1] = doorEntry(image).crop
      const texture = loader.load(image, () => renderer.initTexture(texture))
      texture.colorSpace = THREE.SRGBColorSpace
      texture.repeat.set(u1 - u0, v1 - v0)
      texture.offset.set(u0, 1 - v1)
      entry.fallback = texture
    }
    return entry.fallback
  }
  function applyDoorTextures(image) {
    const entry = doorTextures.get(image)
    const ready = entry.ready >= 3
    leafMat.map = ready ? entry.albedo : fallbackFor(image)
    leafMat.normalMap = ready ? entry.normal : flatNormal
    leafMat.roughnessMap = ready ? entry.mask : flatMask
    leafMat.metalnessMap = ready ? entry.mask : flatMask
    leverBand.uMapScale.value.copy(ready ? { x: 1, y: 1 } : leafMat.map.repeat)
  }

  // Height maps of carved models (<id>-h.webp), read on the CPU: the carving
  // is real displaced geometry, with its own normals and shadows.
  const heightMaps = new Map() // image -> { data, w, h } | 'loading' | 'none'
  function heightFor(image) {
    const known = heightMaps.get(image)
    if (known) return typeof known === 'object' ? known : null
    heightMaps.set(image, 'loading')
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(img, 0, 0)
      const pixels = ctx.getImageData(0, 0, c.width, c.height).data
      const data = new Float32Array(c.width * c.height)
      for (let i = 0; i < data.length; i += 1) data[i] = pixels[i * 4] / 255
      heightMaps.set(image, { data, w: c.width, h: c.height })
      if (doorway?.image === image) {
        doorway.carvings.forEach(displaceCarving)
        shadowState = ''
      }
    }
    img.onerror = () => heightMaps.set(image, 'none')
    img.src = `${TEX}${doorEntry(image).id}-h.webp`
    return null
  }
  const CARVE_DEPTH = 0.0065 // metres of relief at the brightest carving
  function displaceCarving(carving) {
    const field = heightFor(carving.image)
    if (!field) return
    const { geometry } = carving.mesh
    const pos = geometry.attributes.position
    const uv = geometry.attributes.uv
    const [u0, v0, u1, v1] = carving.zone
    const sample = (u, v) => {
      const x = Math.min(field.w - 1.001, Math.max(0, u * field.w - 0.5))
      const y = Math.min(field.h - 1.001, Math.max(0, v * field.h - 0.5))
      const xi = Math.floor(x)
      const yi = Math.floor(y)
      const fx = x - xi
      const fy = y - yi
      const at = (xx, yy) => field.data[yy * field.w + xx]
      return (at(xi, yi) * (1 - fx) + at(xi + 1, yi) * fx) * (1 - fy) + (at(xi, yi + 1) * (1 - fx) + at(xi + 1, yi + 1) * fx) * fy
    }
    for (let i = 0; i < pos.count; i += 1) {
      const u = uv.getX(i)
      const v = 1 - uv.getY(i) // from the top, as the image
      const edge = Math.min((u - u0) / (u1 - u0), (u1 - u) / (u1 - u0), (v - v0) / (v1 - v0), (v1 - v) / (v1 - v0))
      const fade = smooth(0, 0.07, edge)
      const d = (sample(u, v) - 0.5) * 2 * CARVE_DEPTH * fade
      pos.setZ(i, Math.max(-0.0006, d))
    }
    pos.needsUpdate = true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
  }

  // ---- Doorway (rebuilt per door) -----------------------------------------
  let doorway = null
  function disposeDoorway() {
    if (!doorway) return
    scene.remove(doorway.group)
    doorway.group.traverse((obj) => {
      if (obj.isMesh && !obj.userData.shared) obj.geometry.dispose()
      if (obj.isMesh && obj.userData.ownMaterial) obj.material.dispose()
    })
    doorway = null
  }

  // Skirting: rotation.y = +-90deg; the depth sign follows the side.
  const skirtRight = skirtingProfile((d, h) => [-d, h])
  const skirtLeft = skirtingProfile((d, h) => [d, h])

  function buildDoorway(sceneInfo) {
    disposeDoorway()
    const info = doorEntry(sceneInfo.image)
    const group = new THREE.Group()
    const leaves = sceneInfo.leaves === 2 ? 2 : 1
    const split = info.split ?? 0.5
    const leafW = H * info.ratio // clear opening = leaf width, no gaps
    const W = leafW + 2 * LINING
    const Ho = H + LINING
    const edge = new THREE.Color(info.edge)
    // Jamb and leaf edges take the door's own colour (as the leaf renders:
    // paint x tint); the casing a shade off it, as a separate piece.
    const paint = edge.clone().multiply(LEAF_TINT)
    frameMat.color.copy(paint).multiplyScalar(0.97)
    casingMat.color.copy(frameMat.color)
    liningMat.color.copy(paint)
    edgeMat.color.copy(paint)
    liningMat.emissive.copy(paint).multiplyScalar(0.12)
    // The raking key comes from the side away from the camera.
    const keySide = sceneInfo.leaves === 2 ? -1 : sceneInfo.handleSide === 'left' ? 1 : -1
    key.position.set(keySide * 0.95, 2.85, 1.35)
    key.target.position.set(-keySide * 0.05, 1.3, 0)
    key.target.updateMatrixWorld()

    const add = (geometry, material, x, y, z, parent = group, shadows = true) => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(x, y, z)
      mesh.castShadow = shadows
      mesh.receiveShadow = shadows
      parent.add(mesh)
      return mesh
    }
    const box = (w, h, d, material, x, y, z, parent) => add(new THREE.BoxGeometry(w, h, d), material, x, y, z, parent)

    // The wall is one solid with the opening cut out: no joints, no seams.
    const outline = new THREE.Shape()
    outline.moveTo(-WALL_W / 2, -0.5)
    outline.lineTo(WALL_W / 2, -0.5)
    outline.lineTo(WALL_W / 2, WALL_H)
    outline.lineTo(-WALL_W / 2, WALL_H)
    outline.closePath()
    const hole = new THREE.Path()
    hole.moveTo(-W / 2, -0.1)
    hole.lineTo(-W / 2, Ho)
    hole.lineTo(W / 2, Ho)
    hole.lineTo(W / 2, -0.1)
    hole.closePath()
    outline.holes.push(hole)
    add(new THREE.ExtrudeGeometry(outline, { depth: T, bevelEnabled: false, curveSegments: 1 }), wallMat, 0, 0, -T)
    box(W, 0.1, T, liningMat, 0, -0.05, -T / 2) // threshold below floor level

    // Jamb linings tucked 1 cm into the wall, and door stops overlapping the
    // leaf edges: no gap, no light leak round a shut door.
    const tuck = 0.01
    box(LINING + tuck, Ho + tuck, T, liningMat, -W / 2 + (LINING - tuck) / 2, (Ho + tuck) / 2, -T / 2)
    box(LINING + tuck, Ho + tuck, T, liningMat, W / 2 - (LINING - tuck) / 2, (Ho + tuck) / 2, -T / 2)
    box(W - 2 * LINING, LINING + tuck, T, liningMat, 0, Ho - (LINING - tuck) / 2, -T / 2)
    const stopZ = LEAF_FRONT + STOP_D / 2
    box(STOP_W, H, STOP_D, liningMat, -leafW / 2 + STOP_W / 2, H / 2, stopZ)
    box(STOP_W, H, STOP_D, liningMat, leafW / 2 - STOP_W / 2, H / 2, stopZ)
    box(leafW, STOP_W, STOP_D, liningMat, 0, H - STOP_W / 2, stopZ)

    // The casing in the product's own style (see doorParts.js).
    const casingStyle = sceneInfo.casingStyle ?? 'classic'
    const casing = buildCasing(casingStyle, { W, Ho, solid: frameMat, swept: casingMat })
    group.add(casing.group)

    // White skirting on both sides, from the casing outwards.
    const run = WALL_W / 2 - casing.halfW
    ;[-1, 1].forEach((side) => {
      const geo = new THREE.ExtrudeGeometry(side > 0 ? skirtRight : skirtLeft, { depth: run, bevelEnabled: false, curveSegments: 4 })
      const mesh = add(geo, skirtMat, 0, 0, 0)
      mesh.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2
      mesh.position.set(side * (casing.halfW + 0.002), 0, 0)
    })

    // Contact shadows and corner occlusion (cheap baked AO).
    const shade = (w, h, x, y, z, rx, ry, rz, opacity) => {
      const mesh = add(new THREE.PlaneGeometry(w, h), contactMat.clone(), x, y, z, group, false)
      mesh.userData.ownMaterial = true
      mesh.material.opacity = opacity
      mesh.rotation.set(rx, ry, rz)
      mesh.renderOrder = 1
      return mesh
    }
    shade(WALL_W, 0.45, 0, 0.002, 0.225, -Math.PI / 2, 0, 0, 0.45) // wall/floor
    shade(2 * casing.halfW + 0.1, 0.16, 0, 0.003, 0.08, -Math.PI / 2, 0, 0, 0.35) // casing/floor
    // A thin dark line on the wall all round the casing (the plane's dark
    // edge is its +y edge, turned to face the casing).
    const legTop = casing.top - 0.02
    ;[-1, 1].forEach((side) => shade(legTop, 0.035, side * (casing.halfW + 0.0175), legTop / 2, 0.0008, 0, 0, side > 0 ? Math.PI / 2 : -Math.PI / 2, 0.38))
    shade(2 * (casing.crownW ?? casing.halfW), 0.03, 0, casing.top + 0.015, 0.0008, 0, 0, Math.PI, 0.3)

    // Light pool, doorway haze, and the light shaft out of the doorway.
    const pool = add(new THREE.PlaneGeometry(W * 3.2, 4.2), poolMat, 0, 0.004, 2.1, group, false)
    pool.rotation.x = -Math.PI / 2
    pool.renderOrder = 2
    const haze = add(new THREE.PlaneGeometry(W * 2.2, Ho * 1.5), hazeMat, 0, Ho * 0.5, 0.25, group, false)
    haze.renderOrder = 3
    // Frustum from the opening (z = 0) widening and dropping toward the room.
    const beamLen = 1.5
    const near = [[-W / 2, 0.02], [W / 2, 0.02], [W / 2, Ho - 0.02], [-W / 2, Ho - 0.02]]
    const far = [[-W / 2 - 0.22, 0], [W / 2 + 0.22, 0], [W / 2 + 0.18, Ho * 0.72], [-W / 2 - 0.18, Ho * 0.72]]
    const beamPos = []
    const beamUv = []
    // Three sheets: left, top, right (the floor takes the pool).
    ;[[0, 3], [3, 2], [2, 1]].forEach(([a, b]) => {
      const quad = [[near[a], 0, 0], [near[b], 1, 0], [far[a], 0, 1], [far[b], 1, 1]].map(([[x, y], u, v]) => [x, y, v * beamLen, u, v])
      ;[0, 2, 1, 1, 2, 3].forEach((k) => {
        beamPos.push(quad[k][0], quad[k][1], quad[k][2])
        beamUv.push(quad[k][3], quad[k][4])
      })
    })
    const beamGeo = new THREE.BufferGeometry()
    beamGeo.setAttribute('position', new THREE.Float32BufferAttribute(beamPos, 3))
    beamGeo.setAttribute('uv', new THREE.Float32BufferAttribute(beamUv, 2))
    beamGeo.computeVertexNormals()
    const beamMesh = add(beamGeo, beamMat, 0, 0, -0.02, group, false)
    beamMesh.renderOrder = 4
    // Dust motes only inside that shaft.
    const dustPos = dustGeo.attributes.position
    for (let i = 0; i < dustCount; i += 1) {
      const t = 0.08 + dustSeed[i * 3 + 2] * 0.8 // along the shaft
      const halfW = W / 2 + 0.2 * t
      const top = lerp(Ho, Ho * 0.72, t) * 0.9
      dustPos.setXYZ(i, (dustSeed[i * 3] - 0.5) * 2 * halfW * 0.8, 0.12 + dustSeed[i * 3 + 1] * (top - 0.12), t * beamLen)
    }
    dustPos.needsUpdate = true

    // Leaves: a pivot on the back face at the hinge edge, so the leaf swings
    // away from the camera (into the room) without cutting the jamb. `shaded`
    // lists the edges that meet a stop (not the meeting edges of a pair).
    const makeLeaf = (width, u0, u1, hinge, shaded) => {
      const geometry = new RoundedBoxGeometry(width, LEAF_H, LEAF_D, 2, 0.003)
      // UVs from position: the front shows this leaf's slice of the photo, the
      // back the same slice seen through (as on a real door, handle mirrored).
      const pos = geometry.attributes.position
      const uv = geometry.attributes.uv
      for (let i = 0; i < pos.count; i += 1) {
        uv.setXY(i, u0 + ((pos.getX(i) + width / 2) / width) * (u1 - u0), (pos.getY(i) + LEAF_H / 2) / LEAF_H)
      }
      uv.needsUpdate = true
      const pivotX = hinge === 'left' ? -width / 2 : width / 2
      const pivot = new THREE.Group()
      const mesh = new THREE.Mesh(geometry, [edgeMat, edgeMat, edgeMat, edgeMat, leafMat, leafMat])
      mesh.position.set(-pivotX, H / 2 - 0.002, LEAF_D / 2)
      mesh.castShadow = true
      mesh.receiveShadow = true
      pivot.add(mesh)
      // Three hinges on the hinge edge (room side: the door opens away).
      ;[0.18, 0.5, 0.86].forEach((f) => {
        const knuckle = add(new THREE.CylinderGeometry(0.007, 0.007, 0.1, 10), hingeMat, 0, H * f, 0, pivot)
        knuckle.castShadow = false
      })
      // A thin dark line along the stops (dark edge = the plane's +y edge).
      const strip = (w, x, y, rz) => {
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.016), leafShadeMat)
        plane.position.set(x, y, LEAF_D / 2 + 0.0006)
        plane.rotation.z = rz
        plane.renderOrder = 1
        mesh.add(plane)
      }
      if (shaded.includes('left')) strip(LEAF_H, -width / 2 + 0.008, 0, Math.PI / 2)
      if (shaded.includes('right')) strip(LEAF_H, width / 2 - 0.008, 0, -Math.PI / 2)
      strip(width, 0, LEAF_H / 2 - 0.008, 0)
      group.add(pivot)
      return { pivot, hinge, mesh, u0, u1, width }
    }

    const leavesOut = []
    if (leaves === 2) {
      const leftW = leafW * split
      const left = makeLeaf(leftW, 0, split, 'left', ['left'])
      left.pivot.position.set(-leafW / 2, 0, LEAF_FRONT - LEAF_D)
      const right = makeLeaf(leafW - leftW, split, 1, 'right', ['right'])
      right.pivot.position.set(leafW / 2, 0, LEAF_FRONT - LEAF_D)
      leavesOut.push(left, right)
    } else {
      const hinge = sceneInfo.handleSide === 'left' ? 'right' : 'left'
      const leaf = makeLeaf(leafW, 0, 1, hinge, ['left', 'right'])
      leaf.pivot.position.set(hinge === 'left' ? -leafW / 2 : leafW / 2, 0, LEAF_FRONT - LEAF_D)
      leavesOut.push(leaf)
    }
    const leafOf = (u) => (leaves === 2 && u < split ? leavesOut[0] : leavesOut[leavesOut.length - 1])
    // A point on the leaf photo (u across the whole door, v from the top) in
    // the local frame of the leaf mesh that shows it.
    const onLeaf = (leaf, u, v) => [((u - leaf.u0) / (leaf.u1 - leaf.u0) - 0.5) * leaf.width, (0.5 - v) * LEAF_H]

    // Real mouldings swept along the panel lines of the photo (outer edge on
    // the drawn line), raised fields, foot shades; they wear the photo's own
    // pixels (planar), and cast and receive shadows.
    const withLeafUv = (geometry, leaf) => {
      const pos = geometry.attributes.position
      const uv = new Float32Array(pos.count * 2)
      for (let i = 0; i < pos.count; i += 1) {
        uv[i * 2] = leaf.u0 + (pos.getX(i) / leaf.width + 0.5) * (leaf.u1 - leaf.u0)
        uv[i * 2 + 1] = pos.getY(i) / LEAF_H + 0.5
      }
      geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
      return geometry
    }
    const onLeafFace = (geometry, leaf, material, lift, shadows) => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.z = LEAF_D / 2 + lift
      mesh.castShadow = shadows
      mesh.receiveShadow = shadows
      if (!shadows) mesh.renderOrder = 1
      leaf.mesh.add(mesh)
      return mesh
    }
    ;(sceneInfo.panels ?? []).forEach((panel) => {
      if (!panel.uv) return
      const leaf = leafOf((panel.uv[0] + panel.uv[2]) / 2)
      const toXY = (u, v) => onLeaf(leaf, u, v)
      const parts = panelGeometry(panel, toXY, leafW)
      onLeafFace(withLeafUv(parts.moulding, leaf), leaf, leafMat, -0.0002, true)
      if (parts.field) onLeafFace(withLeafUv(parts.field, leaf), leaf, leafMat, -0.0002, true)
      parts.shades.forEach((geometry) => onLeafFace(geometry, leaf, footShadeMat, 0, false))
    })

    // Carving: a dense plane over each ornament zone, displaced from the
    // height map (when it arrives), wearing the leaf material itself.
    const carvings = []
    ;(sceneInfo.carving ?? []).forEach((zone) => {
      const leaf = leafOf((zone[0] + zone[2]) / 2)
      const [ax, ay] = onLeaf(leaf, zone[0], zone[1])
      const [bx, by] = onLeaf(leaf, zone[2], zone[3])
      const step = tier === 'high' ? 0.0028 : 0.0056
      const geometry = new THREE.PlaneGeometry(bx - ax, ay - by, Math.ceil((bx - ax) / step), Math.ceil((ay - by) / step))
      geometry.translate((ax + bx) / 2, (ay + by) / 2, 0)
      withLeafUv(geometry, leaf)
      const mesh = onLeafFace(geometry, leaf, leafMat, 0.0002, true)
      carvings.push({ mesh, zone, image: sceneInfo.image })
    })

    // Hardware over the handle drawn in the photo. The manifest has, per
    // handle: the lever axis (uv), the column of rose and key plate (plate),
    // the lever's length and thickness and which way it points (dir); the
    // product's handleStyle gives finish and rose, its handleUV the axis.
    const [styleFinish, styleShape] = (sceneInfo.handleStyle ?? '').split('-')
    const shape = ['square', 'round', 'plate'].includes(styleShape) ? styleShape : info.handleShape ?? 'square'
    const handles = (info.handles ?? []).map((h) => ({ ...h }))
    const active = leaves === 2
      ? handles.find((h) => h.uv[0] >= split && h.dir > 0) ?? handles.find((h) => h.uv[0] >= split) ?? handles[0]
      : handles[0]
    const wanted = sceneInfo.handleUV
    if (active && wanted && Math.hypot(wanted[0] - active.uv[0], wanted[1] - active.uv[1]) < 0.05) {
      const du = wanted[0] - active.uv[0]
      const dv = wanted[1] - active.uv[1]
      active.uv = [wanted[0], wanted[1]]
      if (active.plate) active.plate = [active.plate[0] + du, active.plate[1] + dv, active.plate[2] + du, active.plate[3] + dv]
    }

    let activeLever = null
    handles.forEach((h) => {
      const leaf = leafOf(h.uv[0])
      const material = FINISHES[styleFinish] ?? FINISHES[h.style] ?? FINISHES.gold
      const [px, py] = onLeaf(leaf, h.uv[0], h.uv[1])
      const root = new THREE.Group()
      root.position.set(px, py, LEAF_D / 2)
      leaf.mesh.add(root)
      const part = (geometry, mat, x, y, z = 0) => {
        const mesh = new THREE.Mesh(geometry, mat)
        mesh.position.set(x, y, z)
        mesh.castShadow = true
        root.add(mesh)
        return mesh
      }
      const margin = 0.003
      const dir = h.dir >= 0 ? 1 : -1
      const thick = h.lever[1] * H // the drawn lever's height
      const b = Math.max(thick * 0.6, 0.0065)
      const plate = h.plate ?? [h.uv[0] - 0.02, h.uv[1] - 0.012, h.uv[0] + 0.02, h.uv[1] + 0.012]
      // With a key left in the lock, the key plate ends where the key hangs.
      const key = shape === 'plate' ? null : h.key
      const [x0, top] = onLeaf(leaf, plate[0], plate[1])
      const [x1, bottom] = onLeaf(leaf, plate[2], key ? key.top : plate[3])
      const cx = (x0 + x1) / 2 - px
      const w = Math.max(x1 - x0 + 2 * margin, 2 * b + 0.012)
      const topY = top - py + margin // relative to the lever axis, up +
      const bottomY = bottom - py - margin
      let face = 0.009 // front of the rose or plate
      let keyY = null
      if (shape === 'plate') {
        // One long backplate under lever and keyhole.
        const plateTop = Math.max(topY, w / 2)
        const plateBottom = Math.min(bottomY, -w / 2)
        face = 0.008
        part(plateGeometry(w, plateTop - plateBottom, 0.006, face), material, cx, (plateTop + plateBottom) / 2)
        if (-plateBottom > 0.07) keyY = plateBottom + 0.034
      } else {
        // Rose, and a key plate below it where the photo has one: apart, with
        // the gap measured on the photo, or a little below the rose.
        let gapTop = null
        let gapBottom = null
        if (h.gap) {
          gapTop = onLeaf(leaf, h.uv[0], h.gap[0])[1] - py - margin
          gapBottom = onLeaf(leaf, h.uv[0], h.gap[1])[1] - py + margin
          if (gapTop - gapBottom < 0.003) gapTop = gapBottom = null
        }
        let kTop
        if (shape === 'round') {
          const R = Math.max(w / 2, b + 0.007, topY, gapTop === null ? 0 : -gapTop)
          part(roseGeometry(R, 0.01), material, cx, 0)
          face = 0.01
          kTop = gapBottom === null ? -R - 0.004 : Math.min(gapBottom, -R - 0.002)
        } else {
          const roseTop = Math.max(w / 2, topY)
          let roseBottom = gapTop === null ? -w / 2 : Math.min(-w / 2, gapTop)
          if (gapTop === null && roseBottom - bottomY < 0.25 * w) roseBottom = Math.min(roseBottom, bottomY)
          part(plateGeometry(w, roseTop - roseBottom, 0.005, 0.009), material, cx, (roseTop + roseBottom) / 2)
          kTop = gapBottom === null ? roseBottom - 0.004 : Math.min(gapBottom, roseBottom - 0.002)
        }
        const kh = kTop - bottomY
        if (kh > 0.012) {
          if (shape === 'round' && kh <= w * 1.3) part(roseGeometry(Math.max(w / 2, kh / 2), 0.007), material, cx, kTop - kh / 2)
          else part(plateGeometry(w, kh, shape === 'round' ? w / 2 : 0.005, 0.007), material, cx, kTop - kh / 2)
          keyY = kTop - Math.min(kh / 2, 0.02)
        }
      }
      if (key) {
        // The key: a round bow on the keyhole, the blade hanging below it,
        // a little wider and longer than the drawn one, nickel silver.
        const bowY = keyY ?? bottomY - 0.012
        const bow = Math.min(0.018, Math.max(0.011, w * 0.45))
        const [kx, kBottom] = onLeaf(leaf, key.x, key.bottom)
        const blade = Math.max(key.width * leafW * 1.25 + 0.002, 0.006)
        const length = bowY - (kBottom - py - 0.003)
        part(plateGeometry(bow, bow * 1.1, bow / 2, 0.0025), FINISHES.chrome, kx - px, bowY, 0.0075)
        if (length > 0.01) part(plateGeometry(blade, length, blade * 0.35, 0.002), FINISHES.chrome, kx - px, bowY - length / 2, 0.0072)
      } else if (keyY !== null) {
        const keyhole = part(keyholeGeo, keyholeMat, cx, keyY, (shape === 'plate' ? face : 0.007) + 0.0004)
        keyhole.castShadow = false
        keyhole.userData.shared = true
      }

      // The lever: out of the rose, a soft bend, then along the leaf just
      // past the end of the drawn one; squarish on square roses, oval else.
      const L = h.lever[0] * leafW * 1.04 + 0.004
      const a = shape === 'square' ? 0.0055 : 0.0065
      const z = 0.045
      const tip = Math.min(a, b)
      const path = [
        [0, 0, face * 0.4],
        [0, 0, z * 0.62],
        [dir * 0.007, 0, z * 0.93],
        [dir * 0.024, 0, z],
        [dir * L * 0.6, 0, z + 0.002],
        [dir * (L - tip), 0, z - 0.004],
      ].map(([x, y, zz]) => new THREE.Vector3(x, y, zz))
      const lever = new THREE.Group()
      const arm = new THREE.Mesh(leverGeometry(path, a, b, shape === 'square' ? 4 : 2.4), material)
      arm.castShadow = true
      lever.add(arm)
      lever.userData.dir = dir
      root.add(lever)
      if (h === active) activeLever = lever
    })

    // The strip of the leaf under the active lever (see leverBand).
    const band = new THREE.Vector4(-1, -1, -1, -1)
    if (active) {
      const [u, v] = active.uv
      const end = u + (active.dir >= 0 ? 1 : -1) * (active.lever[0] + 0.012)
      const half = active.lever[1] * 0.85 + 0.004
      band.set(Math.min(u, end), 1 - v - half, Math.max(u, end), 1 - v + half)
    }
    leverBand.uBand.value.copy(band)

    scene.add(group)
    doorway = {
      group,
      leaves: leavesOut,
      lever: activeLever,
      leafW,
      W,
      casing,
      carvings,
      image: sceneInfo.image,
      handleSide: sceneInfo.handleSide,
      double: leaves === 2,
      key: keyOf(sceneInfo),
    }
    texturesFor(sceneInfo.image)
    applyDoorTextures(sceneInfo.image)
    carvings.forEach(displaceCarving)
    shadowState = ''
  }
  const keyOf = (s) => `${s.image}|${s.leaves === 2 ? 2 : 1}|${s.handleSide}|${s.handleStyle ?? ''}|${s.casingStyle ?? ''}|${(s.panels ?? []).length}|${(s.carving ?? []).length}`

  // Camera distance that frames door and casing on any screen shape.
  const restDistance = () => {
    const { top, halfW, crownW } = doorway.casing
    const vertical = Math.max((top + 0.36) / 0.8, (2 * Math.max(halfW, crownW ?? 0) + 0.4) / (0.86 * camera.aspect))
    return vertical / (2 * Math.tan(deg(DOOR_MOTION.fovFrom / 2)))
  }
  const lookY = () => doorway.casing.top / 2 + 0.04
  const tmp = new THREE.Vector3()

  // A gentle three-quarter view from the handle side for single doors, so the
  // leaf is seen swinging away; straight on for two-leaf doors.
  const sideSign = () => (doorway.double ? 0 : doorway.handleSide === 'left' ? -1 : 1)
  const restPose = () => [sideSign() * 0.7, 1.38, restDistance()]

  function setCamera(x, y, z, lx, ly, lz, fov) {
    camera.position.set(x, y, z)
    if (Math.abs(camera.fov - fov) > 1e-3) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    camera.lookAt(tmp.set(lx, ly, lz))
  }

  let fromOpacity = 0
  // DOM layers: only written when the value changes.
  const setOpacity = (el, value) => {
    const v = value <= 0.001 ? '0' : value >= 0.999 ? '1' : value.toFixed(3)
    if (el.style.opacity !== v) el.style.opacity = v
  }

  // The whole choreography as a pure function of time.
  function pose(ms) {
    const { leaves } = doorway
    const tl = DOOR_TIMELINE

    // The lever is pressed down and let go as the latch releases.
    const down = ease.outCubic(progress(ms, [tl.handle[0] - 30, tl.handle[0] + 50]))
    const up = ease.inOutSine(progress(ms, [tl.handle[1] - 40, tl.handle[1] + 90]))
    const press = down * (1 - up)
    if (doorway.lever) doorway.lever.rotation.z = -doorway.lever.userData.dir * deg(DOOR_MOTION.leverPress) * press
    leverBand.uBandFill.value = Math.min(1, press * 10)

    // Latch release: the leaf gives a touch, then the spring swing.
    const nudge = Math.sin(Math.PI * progress(ms, tl.handle)) * deg(DOOR_MOTION.handleNudge)
    const lightUp = ease.outCubic(progress(ms, [tl.open[0], tl.open[0] + 380]))
    let opened = 0
    leaves.forEach((leaf, index) => {
      // On a two-leaf door the passive leaf follows 50 ms later.
      const delay = doorway.double && index === 0 ? 50 : 0
      const open = ease.spring(progress(ms - delay, tl.open))
      opened = Math.max(opened, open)
      const angle = deg(DOOR_MOTION.openAngle) * open + nudge
      leaf.pivot.rotation.y = leaf.hinge === 'left' ? angle : -angle
    })
    leafShadeMat.opacity = 0.42 * (1 - Math.min(1, opened * 4))
    const casters = `${doorway.key}|${leaves.map((leaf) => leaf.pivot.rotation.y.toFixed(4)).join(',')}|${doorway.lever?.rotation.z.toFixed(3)}|${tier}`
    if (casters !== shadowState) {
      shadowState = casters
      renderer.shadowMap.needsUpdate = true
    }

    // Camera: slow dolly-in through cover and open, then the push-through.
    const rest = restPose()
    const approach = ease.outCubic(progress(ms, [tl.cover[0], tl.push[0]]))
    const push = ease.inOutCubic(progress(ms, tl.push))
    const ax = lerp(rest[0] * 1.2, rest[0], approach)
    const ay = lerp(rest[1] + 0.06, rest[1], approach)
    const az = lerp(rest[2] + DOOR_MOTION.dollyFrom, rest[2] - 0.3, approach)
    const click = progress(ms, [tl.handle[0] + 40, tl.handle[1] + 60])
    const shake = click > 0 && click < 1 ? Math.sin(click * Math.PI * 5) * (1 - click) * 0.004 : 0
    setCamera(
      lerp(ax, 0, push),
      lerp(ay, 1.3, push) + shake,
      lerp(az, -2.4, push),
      0,
      lerp(lookY(), 1.3, push),
      lerp(0, -12, push),
      lerp(DOOR_MOTION.fovFrom, DOOR_MOTION.fovTo, push),
    )

    // The room lights are simply on (the canvas is only shown under the veil).
    key.intensity = KEY_INTENSITY
    downlights.forEach((spot) => {
      spot.intensity = DOWN_INTENSITY
    })
    bloomMat.opacity = 0.55
    beam.intensity = BEAM_INTENSITY * lightUp
    leafMat.emissiveIntensity = 0.9 * lightUp
    poolMat.opacity = 0.2 * lightUp * (1 - push * 0.6)
    hazeMat.opacity = 0.06 * lightUp + 0.2 * push
    beamMat.uniforms.uStrength.value = 0.12 * lightUp * (1 - push)
    dust.visible = tier === 'high'
    dustMat.opacity = 0.22 * lightUp * (1 - push)
    dust.position.y = ms * 0.00003

    // DOM layers. The canvas is shown (opacity 1) only between the end of the
    // cover and the start of the reveal, always under a solid layer when it
    // switches: never blended with the page.
    const shown = ms >= tl.cover[1] && ms < tl.reveal[0]
    setOpacity(host, shown ? 1 : 0)
    const veilIn = lerp(fromOpacity, 1, ease.inOutSine(progress(ms, tl.cover)))
    const veilOut = 1 - ease.inOutSine(progress(ms, [tl.emerge[0], tl.emerge[0] + 0.55 * (tl.emerge[1] - tl.emerge[0])]))
    setOpacity(veil, ms < tl.cover[1] ? veilIn : veilOut)
    setOpacity(iris, ms < tl.cover[1] ? 0 : 1 - ease.inOutSine(progress(ms, tl.emerge)))
    setOpacity(flood, ms < tl.reveal[0] ? ease.inOutSine(progress(ms, tl.flood)) : 1 - ease.inOutSine(progress(ms, tl.reveal)))
  }

  function resize() {
    const width = window.innerWidth
    const height = window.innerHeight
    const size = renderer.getSize(new THREE.Vector2())
    if (size.x !== width || size.y !== height) renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }

  // Adaptive quality: within a transition the pixel ratio steps down when
  // frames run slow (no shader rebuild); if the first frames average under
  // ~40 fps, the low tier (no shadows, dust or grain) is kept from then on.
  let lastFrame = 0
  let slowFrames = 0
  let frameCount = 0
  let frameSum = 0
  const stats = { frames: 0, maxDelta: 0, sum: 0 }
  function adapt(now) {
    const delta = now - lastFrame
    lastFrame = now
    if (!(delta > 0 && delta < 400)) return
    stats.frames += 1
    stats.sum += delta
    stats.maxDelta = Math.max(stats.maxDelta, delta)
    frameCount += 1
    if (frameCount > 2 && frameCount <= 20) frameSum += delta
    if (frameCount === 20 && frameSum / 18 > 25 && tier === 'high') {
      tier = 'low'
      host.dataset.tier = tier
      try {
        window.localStorage.setItem(TIER_KEY, 'low')
      } catch {
        // ignore
      }
    }
    slowFrames = delta > 30 ? slowFrames + 1 : Math.max(0, slowFrames - 1)
    if (slowFrames >= 4 && pixelRatio > 0.6) {
      slowFrames = 0
      pixelRatio = Math.max(0.6, pixelRatio * 0.75)
      renderer.setPixelRatio(pixelRatio)
      renderer.setSize(window.innerWidth, window.innerHeight, false)
    }
  }

  let state = null
  let raf = 0
  let prebuild = 0
  const whenIdle = (fn) => ('requestIdleCallback' in window ? window.requestIdleCallback(fn, { timeout: 600 }) : window.setTimeout(fn, 120))
  const cancelIdle = (id) => ('cancelIdleCallback' in window ? window.cancelIdleCallback(id) : window.clearTimeout(id))
  function frame(now) {
    if (!state) return
    adapt(now)
    pose(Math.min(now - state.start, DOOR_TIMELINE.total))
    renderer.render(scene, camera)
    raf = requestAnimationFrame(frame)
  }

  const normalise = (sceneInfo) => {
    const fallback = { image: '/images/doors/knyaz-oq.webp', handleSide: 'left', leaves: 1 }
    if (!sceneInfo) return fallback
    if (doorEntry(sceneInfo.image)) return sceneInfo
    // No processed photo for this colour: the product's main photo, same
    // hinges; its handle and panels come from that photo's own data.
    // (the panels and carving were measured on the other photo).
    if (doorEntry(sceneInfo.fallback)) return { ...sceneInfo, image: sceneInfo.fallback, handleUV: undefined, panels: undefined, carving: undefined }
    return fallback
  }
  const ensureDoorway = (sceneInfo) => {
    const info = normalise(sceneInfo)
    if (!doorway || doorway.key !== keyOf(info)) buildDoorway(info)
  }
  const clearLayers = () => {
    host.style.opacity = '0'
    ;[veil, iris, flood].forEach((el) => {
      el.style.opacity = ''
    })
  }

  return {
    // Start the timeline. `opacity`: how much of the page is already covered
    // (a click during the previous fade-out): the veil starts from there.
    start(sceneInfo, opacity = 0) {
      resize()
      if ((key.castShadow ? 'high' : 'low') !== tier) applyTier()
      ensureDoorway(sceneInfo)
      fromOpacity = opacity
      cancelAnimationFrame(raf)
      lastFrame = 0
      frameCount = 0
      frameSum = 0
      state = { start: performance.now() }
      frame(state.start)
    },
    stop() {
      cancelAnimationFrame(raf)
      state = null
      clearLayers()
    },
    // Fetch a door's textures ahead of time (link hover, focus, touch).
    // The doorway itself is built ahead too, in idle time, so the click
    // does not pay for it.
    preload(sceneInfo) {
      const info = normalise(sceneInfo)
      texturesFor(info.image)
      if (info.carving?.length) heightFor(info.image)
      cancelIdle(prebuild)
      prebuild = whenIdle(() => {
        if (!state && (!doorway || doorway.key !== keyOf(info))) buildDoorway(info)
      })
    },
    // Render the frame at `ms` of the timeline (visual checks, debug page).
    renderAt(sceneInfo, ms) {
      resize()
      ensureDoorway(sceneInfo)
      cancelAnimationFrame(raf)
      state = null
      fromOpacity = 0
      pose(ms)
      renderer.render(scene, camera)
    },
    // True once the given door's processed textures are on the GPU.
    isReady(sceneInfo) {
      const info = normalise(sceneInfo)
      const entry = doorTextures.get(info.image)
      const carved = !info.carving?.length || heightMaps.get(info.image) !== 'loading'
      return Boolean(entry && entry.ready >= 3 && carved)
    },
    // Compile the shaders and upload the room textures before the first
    // transition: a single and a two-leaf door are each drawn for real frames
    // (no culling) while the canvas is hidden.
    warm(samples, done) {
      resize()
      const jobs = [...samples]
      let index = 0
      const step = () => {
        if (index < jobs.length) {
          buildDoorway(normalise(jobs[index]))
          const culled = []
          scene.traverse((obj) => {
            if (obj.frustumCulled) {
              obj.frustumCulled = false
              culled.push(obj)
            }
          })
          ;[300, 700, 1000].forEach((ms) => {
            pose(ms)
            renderer.render(scene, camera)
          })
          clearLayers()
          culled.forEach((obj) => {
            obj.frustumCulled = true
          })
          index += 1
          requestAnimationFrame(step)
          return
        }
        clearLayers()
        done?.()
      }
      renderer.compile(scene, camera)
      step()
    },
    stats: () => ({ ...stats, tier, pixelRatio }),
    // Dev only: the three.js objects, for the benchmark scripts.
    debug: import.meta.env.DEV ? () => ({ renderer, scene, camera, key, beam, build: (s) => buildDoorway(normalise(s)), pose }) : undefined,
    dispose() {
      cancelAnimationFrame(raf)
      cancelIdle(prebuild)
      disposeDoorway()
      doorTextures.forEach((entry) => [entry.albedo, entry.normal, entry.mask, entry.fallback].forEach((t) => t?.dispose()))
      disposables.forEach((item) => item.dispose())
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
