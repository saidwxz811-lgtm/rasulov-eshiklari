// Real-time 3D door scene (three.js) for page transitions.
//
// The scene continues the room of the product photos: warm plaster wall with
// a white skirting, herringbone parquet, warm ceiling downlights washing the
// wall, a moulded casing round the opening. The leaf is the product itself:
// its photo (leaf only, delit) with a normal map, a roughness/metal map and
// frosted glass built by scripts/build-door-fx.mjs, under a lacquer clearcoat.
// It hangs on hinges opposite its handle (two-leaf doors on both outer edges)
// and swings away from the camera into a warm, softly lit room; the camera
// walks through and the room's light becomes the next page's colour.
//
// One renderer and one scene, built once. Every leaf shares one material
// (only its textures change), so no shader is ever compiled mid-transition.
// All timings come from src/motion/tokens.ts. Loaded lazily after the intro.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import manifest from './doorFx.manifest.json'
import { DOOR_MOTION, DOOR_TIMELINE, ease, progress } from '../motion/tokens'

const H = 2.2 // leaf height (m)
const T = 0.3 // wall thickness
const LEAF_D = 0.045 // leaf thickness
const LEAF_FRONT = -0.03 // z of the leaf's front face (set back into the jamb)
const LINING = 0.028
const STOP_W = 0.014 // door stop overlap: no light ever leaks round a shut leaf
const STOP_D = 0.012
const CASING = 0.1 // casing (architrave) width
const CASING_D = 0.026
const CEILING = 2.9
const WALL_W = 16
const WALL_H = CEILING + 0.2
const WARM = '#ffe9cc'
const PAGE = '#f5f2ec'
const TEX = '/images/door-fx/'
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

// The room beyond: warm walls lit from a bright far window, the floor in the
// page colour; blurred by construction (only gradients).
const roomTexture = () =>
  canvasTexture(256, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, '#e9dccb')
    g.addColorStop(0.45, '#fbf3e6')
    g.addColorStop(1, '#e8dccc')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    const r = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, w * 0.6)
    r.addColorStop(0, 'rgba(255,250,240,1)')
    r.addColorStop(1, 'rgba(255,250,240,0)')
    ctx.fillStyle = r
    ctx.fillRect(0, 0, w, h)
  }, true)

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

// Classic casing profile across its width (p from the opening outwards)
// and depth (d from the wall): bead at the opening, flat fascia, ogee, back
// band. `map(p, d)` places it in the shape plane for each piece.
function casingProfile(map) {
  const s = new THREE.Shape()
  const W = CASING
  const D = CASING_D
  const at = (p, d) => map(p, d)
  s.moveTo(...at(0, 0))
  s.lineTo(...at(0, D * 0.55))
  s.quadraticCurveTo(...at(0.004, D * 0.72), ...at(0.01, D * 0.6))
  s.lineTo(...at(0.014, D * 0.5))
  s.lineTo(...at(W * 0.62, D * 0.56))
  s.bezierCurveTo(...at(W * 0.7, D * 0.58), ...at(W * 0.74, D * 0.95), ...at(W * 0.82, D * 0.95))
  s.lineTo(...at(W * 0.9, D))
  s.quadraticCurveTo(...at(W, D), ...at(W, D * 0.8))
  s.lineTo(...at(W, 0))
  s.closePath()
  return s
}

// Skirting profile: depth d from the wall, height h; flat board, moulded top.
function skirtingProfile(map) {
  const s = new THREE.Shape()
  const h = 0.12
  const d = 0.016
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

export function createDoorStage(canvas, host, flood) {
  const mobile = Math.min(window.innerWidth, window.innerHeight) < 768
  let tier = pickTier()
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  const maxRatio = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 1.75)
  let pixelRatio = tier === 'low' ? Math.min(1, maxRatio) : maxRatio
  renderer.setPixelRatio(pixelRatio)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.0
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  host.dataset.tier = tier

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#2a2119')
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04)
  scene.environment = envTarget.texture
  scene.environmentIntensity = 0.32
  pmrem.dispose()

  const camera = new THREE.PerspectiveCamera(DOOR_MOTION.fovFrom, 1, 0.04, 60)
  const disposables = [envTarget]
  const keep = (item) => {
    disposables.push(item)
    return item
  }

  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const loader = new THREE.TextureLoader()
  const loadTexture = (src, { srgb = false, repeat = null } = {}) => {
    const texture = loader.load(src, () => renderer.initTexture(texture))
    if (srgb) texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = anisotropy
    if (repeat) {
      texture.wrapS = THREE.RepeatWrapping
      texture.wrapT = THREE.RepeatWrapping
      texture.repeat.set(...repeat)
    }
    return texture
  }

  // ---- Room in front of the door -------------------------------------------
  // Herringbone parquet (CC0, Poly Haven), satin finish.
  const floorSize = [14, 10]
  const floorRepeat = [floorSize[0] / 2.4, floorSize[1] / 2.4]
  const floorMat = keep(new THREE.MeshStandardMaterial({
    color: '#d9c2a6',
    map: keep(loadTexture(`${TEX}env/floor.webp`, { srgb: true, repeat: floorRepeat })),
    normalMap: keep(loadTexture(`${TEX}env/floor-n.webp`, { repeat: floorRepeat })),
    roughnessMap: keep(loadTexture(`${TEX}env/floor-r.webp`, { repeat: floorRepeat })),
    roughness: 0.75, // x the map: ~0.35 on the planks
    metalness: 0,
  }))
  floorMat.normalScale.set(0.6, 0.6)
  const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(...floorSize)), floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.position.z = floorSize[1] / 2
  floor.receiveShadow = true
  scene.add(floor)

  // Warm plaster (CC0, Poly Haven), tinted to the photos' beige.
  const wallMat = keep(new THREE.MeshStandardMaterial({
    color: '#fff3e6',
    map: keep(loadTexture(`${TEX}env/wall.webp`, { srgb: true, repeat: [1 / 2.5, 1 / 2.5] })),
    normalMap: keep(loadTexture(`${TEX}env/wall-n.webp`, { repeat: [1 / 2.5, 1 / 2.5] })),
    roughness: 0.88,
  }))
  wallMat.normalScale.set(0.5, 0.5)

  const ceiling = new THREE.Mesh(keep(new THREE.PlaneGeometry(WALL_W, 10)), keep(new THREE.MeshStandardMaterial({ color: '#efe6da', roughness: 0.9 })))
  ceiling.rotation.x = Math.PI / 2
  ceiling.position.set(0, CEILING, 5)
  scene.add(ceiling)

  // ---- The room beyond the door --------------------------------------------
  const roomTex = keep(roomTexture())
  const roomMat = keep(new THREE.MeshBasicMaterial({ color: '#c9bba8', map: roomTex, side: THREE.BackSide }))
  const room = new THREE.Mesh(keep(new THREE.BoxGeometry(7, CEILING, 9)), roomMat)
  room.position.set(0, CEILING / 2, -T - 4.5)
  scene.add(room)

  // ---- Lights -------------------------------------------------------------
  const hemi = new THREE.HemisphereLight('#fff4e8', '#5a4838', 1.15)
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
  const DOWN_INTENSITY = 11
  const key = new THREE.SpotLight('#ffe2bd', 0, 9, 0.5, 0.85, 2)
  key.position.set(0.15, CEILING - 0.02, 1.25)
  key.target.position.set(0, 1.0, 0)
  key.shadow.mapSize.set(mobile ? 512 : 1024, mobile ? 512 : 1024)
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.02
  key.shadow.radius = 4
  scene.add(key, key.target)
  const KEY_INTENSITY = 26

  // Downlight trims and their bloom (the only bright sources in view).
  const glowTex = keep(glowAlpha())
  const trimMat = keep(new THREE.MeshBasicMaterial({ color: '#fff6e8', toneMapped: false }))
  const bloomMat = keep(new THREE.MeshBasicMaterial({ color: '#ffdcae', alphaMap: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0 }))
  const trimGeo = keep(new THREE.CircleGeometry(0.045, 24))
  const bloomGeo = keep(new THREE.PlaneGeometry(0.7, 0.7))
  ;[[-1.3, 0.32], [1.3, 0.32], [0.15, 1.25]].forEach(([x, z]) => {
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

  // Fine dust drifting in the beam (high tier).
  const dustCount = 110
  const dustPositions = new Float32Array(dustCount * 3)
  for (let i = 0; i < dustCount; i += 1) {
    dustPositions[i * 3] = (Math.random() - 0.5) * 1.6
    dustPositions[i * 3 + 1] = 0.1 + Math.random() * 2
    dustPositions[i * 3 + 2] = 0.05 + Math.random() * 2.2
  }
  const dustGeo = keep(new THREE.BufferGeometry())
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3))
  const dustMat = keep(new THREE.PointsMaterial({ color: WARM, size: 0.012, map: glowTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
  const dust = new THREE.Points(dustGeo, dustMat)
  scene.add(dust)

  // ---- Shared materials ---------------------------------------------------
  const shadeTex = keep(shadeAlpha())
  const contactMat = keep(new THREE.MeshBasicMaterial({ color: '#000', alphaMap: shadeTex, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }))
  const skirtMat = keep(new THREE.MeshStandardMaterial({ color: '#f3efe8', roughness: 0.42 }))
  const frameMat = keep(new THREE.MeshPhysicalMaterial({ color: '#efeae2', roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 }))
  const liningMat = keep(new THREE.MeshStandardMaterial({ color: '#efeae2', roughness: 0.5, emissive: '#3a3026' }))
  const edgeMat = keep(new THREE.MeshStandardMaterial({ color: '#efeae2', roughness: 0.5 }))
  const hingeMat = keep(new THREE.MeshStandardMaterial({ color: '#b8925a', roughness: 0.3, metalness: 1 }))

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
  // roughness (G) and metalness (B) from the mask map, clearcoat on top. The
  // glass (mask R) glows with the room's light as the door opens.
  const leafMat = keep(new THREE.MeshPhysicalMaterial({
    map: blankAlbedo,
    normalMap: flatNormal,
    roughnessMap: flatMask,
    metalnessMap: flatMask,
    roughness: 1,
    metalness: 1,
    clearcoat: 0.6,
    clearcoatRoughness: 0.25,
    emissive: new THREE.Color(WARM),
    emissiveIntensity: 0,
  }))
  leafMat.normalScale.set(1, 1)
  leafMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      'totalEmissiveRadiance *= texture2D( roughnessMap, vRoughnessMapUv ).r;',
    )
  }
  leafMat.customProgramCacheKey = () => 'door-leaf'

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
  }

  // ---- Doorway (rebuilt per door) -----------------------------------------
  let doorway = null
  function disposeDoorway() {
    if (!doorway) return
    scene.remove(doorway.group)
    doorway.group.traverse((obj) => {
      if (obj.isMesh && !obj.userData.shared) obj.geometry.dispose()
    })
    doorway = null
  }

  // Each piece is extruded along its length, then turned into place; the
  // profile is laid out so the depth always ends up facing the room (+z).
  // Legs: rotation.x = -90deg maps shape (x, y) to world (x, -y), extrusion up.
  const legRight = casingProfile((p, d) => [p, -d])
  const legLeft = casingProfile((p, d) => [-p, -d])
  // Head: rotation.y = 90deg maps shape (x, y) to world (-x as z, y), extrusion along x.
  const headShape = casingProfile((p, d) => [-d, p])
  // Skirting: rotation.y = +-90deg; the depth sign follows the side.
  const skirtRight = skirtingProfile((d, h) => [-d, h])
  const skirtLeft = skirtingProfile((d, h) => [d, h])

  function buildDoorway(sceneInfo) {
    disposeDoorway()
    const info = doorEntry(sceneInfo.image)
    const group = new THREE.Group()
    const leaves = sceneInfo.leaves === 2 ? 2 : 1
    const leafW = H * info.ratio // clear opening = leaf width, no gaps
    const W = leafW + 2 * LINING
    const Ho = H + LINING
    const edge = new THREE.Color(info.edge)
    // Casing, jamb and leaf edges take the door's own colour, as in the photos.
    frameMat.color.copy(edge)
    liningMat.color.copy(edge)
    edgeMat.color.copy(edge)
    liningMat.emissive.copy(edge).multiplyScalar(0.18)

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

    // Moulded casing: two legs on plinth blocks, a head with a small cornice.
    const extrude = (shape, depth) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 6 })
    const leftLeg = add(extrude(legLeft, Ho), frameMat, -W / 2, 0, 0)
    leftLeg.rotation.x = -Math.PI / 2
    const rightLeg = add(extrude(legRight, Ho), frameMat, W / 2, 0, 0)
    rightLeg.rotation.x = -Math.PI / 2
    const headW = W + 2 * CASING
    const head = add(extrude(headShape, headW), frameMat, -headW / 2, Ho, 0)
    head.rotation.y = Math.PI / 2
    box(headW + 0.03, 0.035, CASING_D + 0.016, frameMat, 0, Ho + CASING + 0.0175, (CASING_D + 0.016) / 2) // cornice cap
    box(headW + 0.012, 0.012, CASING_D + 0.008, frameMat, 0, Ho + CASING + 0.004, (CASING_D + 0.008) / 2)
    ;[-1, 1].forEach((side) => box(CASING + 0.012, 0.16, CASING_D + 0.008, frameMat, side * (W / 2 + CASING / 2), 0.08, (CASING_D + 0.008) / 2)) // plinth blocks

    // White skirting on both sides, from the plinth blocks outwards.
    const run = (WALL_W - headW) / 2
    ;[-1, 1].forEach((side) => {
      const geo = new THREE.ExtrudeGeometry(side > 0 ? skirtRight : skirtLeft, { depth: run, bevelEnabled: false, curveSegments: 4 })
      const mesh = add(geo, skirtMat, 0, 0, 0)
      mesh.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2
      mesh.position.set(side * (W / 2 + CASING + 0.006), 0, 0)
    })

    // Contact shadows and corner occlusion (cheap baked AO).
    const shade = (w, h, x, y, z, rx, ry, rz, opacity) => {
      const mesh = add(new THREE.PlaneGeometry(w, h), contactMat.clone(), x, y, z, group, false)
      mesh.material.opacity = opacity
      mesh.rotation.set(rx, ry, rz)
      mesh.renderOrder = 1
      return mesh
    }
    shade(WALL_W, 0.45, 0, 0.002, 0.225, -Math.PI / 2, 0, 0, 0.45) // wall/floor
    shade(headW + 0.1, 0.16, 0, 0.003, 0.08, -Math.PI / 2, 0, 0, 0.35) // casing/floor
    // Beside each casing leg, on the wall, dark at the casing (the plane's
    // dark edge is its +y edge, turned to face the casing).
    ;[-1, 1].forEach((side) => shade(Ho + CASING, 0.14, side * (W / 2 + CASING + 0.07), (Ho + CASING) / 2, 0.001, 0, 0, side > 0 ? Math.PI / 2 : -Math.PI / 2, 0.22))

    // Light pool and doorway haze.
    const pool = add(new THREE.PlaneGeometry(W * 3.2, 4.2), poolMat, 0, 0.004, 2.1, group, false)
    pool.rotation.x = -Math.PI / 2
    pool.renderOrder = 2
    const haze = add(new THREE.PlaneGeometry(W * 2.2, Ho * 1.5), hazeMat, 0, Ho * 0.5, 0.25, group, false)
    haze.renderOrder = 3

    // Leaves: a pivot on the back face at the hinge edge, so the leaf swings
    // away from the camera (into the room) without cutting the jamb.
    const makeLeaf = (width, u0, u1, hinge) => {
      const geometry = new RoundedBoxGeometry(width, H - 0.004, LEAF_D, 2, 0.003)
      // UVs from position: the front shows this leaf's slice of the photo, the
      // back the same slice seen through (as on a real door, handle mirrored).
      const pos = geometry.attributes.position
      const uv = geometry.attributes.uv
      for (let i = 0; i < pos.count; i += 1) {
        uv.setXY(i, u0 + ((pos.getX(i) + width / 2) / width) * (u1 - u0), (pos.getY(i) + (H - 0.004) / 2) / (H - 0.004))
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
      group.add(pivot)
      return { pivot, hinge }
    }

    const leavesOut = []
    if (leaves === 2) {
      const split = info.split ?? 0.5
      const leftW = leafW * split
      const left = makeLeaf(leftW, 0, split, 'left')
      left.pivot.position.set(-leafW / 2, 0, LEAF_FRONT - LEAF_D)
      const right = makeLeaf(leafW - leftW, split, 1, 'right')
      right.pivot.position.set(leafW / 2, 0, LEAF_FRONT - LEAF_D)
      leavesOut.push(left, right)
    } else {
      const hinge = sceneInfo.handleSide === 'left' ? 'right' : 'left'
      const leaf = makeLeaf(leafW, 0, 1, hinge)
      leaf.pivot.position.set(hinge === 'left' ? -leafW / 2 : leafW / 2, 0, LEAF_FRONT - LEAF_D)
      leavesOut.push(leaf)
    }

    scene.add(group)
    doorway = {
      group,
      leaves: leavesOut,
      leafW,
      W,
      image: sceneInfo.image,
      handleSide: sceneInfo.handleSide,
      double: leaves === 2,
      key: `${sceneInfo.image}|${leaves}|${sceneInfo.handleSide}`,
    }
    texturesFor(sceneInfo.image)
    applyDoorTextures(sceneInfo.image)
  }

  // Camera distance that frames door and casing on any screen shape.
  const restDistance = () => {
    const vertical = Math.max((H + CASING + 0.45) / 0.8, (doorway.W + 2 * CASING + 0.4) / (0.86 * camera.aspect))
    return vertical / (2 * Math.tan(deg(DOOR_MOTION.fovFrom / 2)))
  }
  const lookY = (H + CASING) / 2 + 0.04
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

  // The whole choreography as a pure function of time.
  function pose(ms) {
    const { leaves } = doorway
    const tl = DOOR_TIMELINE

    // Latch release: the leaf gives a touch, then the spring swing.
    const nudge = Math.sin(Math.PI * progress(ms, tl.handle)) * deg(DOOR_MOTION.handleNudge)
    const lightUp = ease.outCubic(progress(ms, [tl.open[0], tl.open[0] + 380]))
    leaves.forEach((leaf, index) => {
      // On a two-leaf door the passive leaf follows 50 ms later.
      const delay = doorway.double && index === 0 ? 50 : 0
      const open = ease.spring(progress(ms - delay, tl.open))
      const angle = deg(DOOR_MOTION.openAngle) * open + nudge
      leaf.pivot.rotation.y = leaf.hinge === 'left' ? angle : -angle
    })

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
      lerp(lookY, 1.3, push),
      lerp(0, -12, push),
      lerp(DOOR_MOTION.fovFrom, DOOR_MOTION.fovTo, push),
    )

    const on = ease.outCubic(progress(ms, [0, 320]))
    key.intensity = KEY_INTENSITY * on
    downlights.forEach((spot) => {
      spot.intensity = DOWN_INTENSITY * on
    })
    bloomMat.opacity = 0.55 * on
    beam.intensity = BEAM_INTENSITY * lightUp
    leafMat.emissiveIntensity = 0.9 * lightUp
    poolMat.opacity = 0.22 * lightUp * (1 - push * 0.6)
    hazeMat.opacity = 0.08 * lightUp + 0.22 * push
    dust.visible = tier === 'high'
    dustMat.opacity = 0.6 * lightUp
    dust.position.y = ms * 0.00004
    dust.rotation.y = ms * 0.00005

    const cover = ease.outExpo(progress(ms, tl.cover))
    const fade = ease.inOutSine(progress(ms, tl.reveal))
    host.style.opacity = String(lerp(fromOpacity, 1, cover) * (1 - fade))
    flood.style.opacity = String(ease.inOutSine(progress(ms, tl.flood)) * (1 - fade))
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
    // No processed photo for this colour: the product's main photo, same hinges.
    if (doorEntry(sceneInfo.fallback)) return { ...sceneInfo, image: sceneInfo.fallback }
    return fallback
    return sceneInfo
  }
  const ensureDoorway = (sceneInfo) => {
    const info = normalise(sceneInfo)
    const keyOf = `${info.image}|${info.leaves === 2 ? 2 : 1}|${info.handleSide}`
    if (!doorway || doorway.key !== keyOf) buildDoorway(info)
  }

  return {
    // Start the timeline. `opacity` lets a transition begin from an overlay
    // that is still partly visible (a click during the previous fade-out).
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
      host.style.opacity = '0'
      flood.style.opacity = '0'
    },
    // Fetch a door's textures ahead of time (link hover, focus, touch).
    preload(sceneInfo) {
      const info = normalise(sceneInfo)
      texturesFor(info.image)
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
      const entry = doorTextures.get(normalise(sceneInfo).image)
      return Boolean(entry && entry.ready >= 3)
    },
    // Compile the shaders and upload the room textures before the first
    // transition: a single and a two-leaf door are each drawn for real frames
    // (no culling) while the overlay sits at 1 % opacity, invisible.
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
          ;[0, 700].forEach((ms) => {
            pose(ms)
            host.style.opacity = '0.01'
            flood.style.opacity = '0'
            renderer.render(scene, camera)
          })
          culled.forEach((obj) => {
            obj.frustumCulled = true
          })
          index += 1
          requestAnimationFrame(step)
          return
        }
        host.style.opacity = '0'
        done?.()
      }
      renderer.compile(scene, camera)
      step()
    },
    stats: () => ({ ...stats, tier, pixelRatio }),
    dispose() {
      cancelAnimationFrame(raf)
      disposeDoorway()
      doorTextures.forEach((entry) => [entry.albedo, entry.normal, entry.mask, entry.fallback].forEach((t) => t?.dispose()))
      disposables.forEach((item) => item.dispose())
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
