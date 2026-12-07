// Real-time 3D door scene (three.js) for page transitions.
//
// One renderer, one scene, built once and reused. A fluted dark wall with a
// recessed doorway (cream casing, bronze bead, door stops so no light leaks
// round the leaf), a bevelled solid leaf with the shop's own door photo on
// both faces, a warm key light, and a bright ivory room beyond. On each
// transition the door unlatches, swings inward on a spring, light from the
// room spills across the floor, and the camera walks through the threshold
// until the light fills the screen with the page colour.
//
// All timings come from src/motion/tokens.ts. Loaded lazily after the intro.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { DOOR_MOTION, DOOR_TIMELINE, ease, progress } from '../motion/tokens'

const H = 2.2 // leaf height (m)
const T = 0.34 // wall thickness
const LEAF_D = 0.048 // leaf thickness
const LEAF_FRONT = -0.03 // z of the leaf's front face (set back into the jamb)
const LINING = 0.03
const STOP_W = 0.016 // how far the door stop overlaps the leaf edge
const STOP_D = 0.014
const CASING = 0.12
const WALL_W = 18
const WALL_H = 9
const FLUTE = 0.11
const IVORY = '#f5f2ec'
const WARM = '#fff1dc'
const KEY_INTENSITY = 150
const BEAM_INTENSITY = 150
const TIER_KEY = 'door-fx-tier'

const lerp = (a, b, t) => a + (b - a) * t
const deg = THREE.MathUtils.degToRad

function canvasTexture(width, height, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d'), width, height)
  return new THREE.CanvasTexture(canvas)
}

// Rounded flute profile used as a bump map on the wall.
const flutedBump = () => {
  const texture = canvasTexture(64, 2, (ctx) => {
    const image = ctx.createImageData(64, 2)
    for (let x = 0; x < 64; x += 1) {
      const v = Math.round(Math.pow(Math.sin((Math.PI * (x + 0.5)) / 64), 0.45) * 255)
      for (let y = 0; y < 2; y += 1) {
        const i = (y * 64 + x) * 4
        image.data[i] = image.data[i + 1] = image.data[i + 2] = v
        image.data[i + 3] = 255
      }
    }
    ctx.putImageData(image, 0, 0)
  })
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  return texture
}

// Soft light pool: bright at the threshold, fading with distance and to the sides.
const lightPoolAlpha = () =>
  canvasTexture(64, 128, (ctx, w, h) => {
    const along = ctx.createLinearGradient(0, 0, 0, h)
    along.addColorStop(0, 'rgba(255,255,255,1)')
    along.addColorStop(0.35, 'rgba(255,255,255,.55)')
    along.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = along
    ctx.fillRect(0, 0, w, h)
    ctx.globalCompositeOperation = 'destination-in'
    const across = ctx.createLinearGradient(0, 0, w, 0)
    across.addColorStop(0, 'rgba(0,0,0,0)')
    across.addColorStop(0.2, 'rgba(0,0,0,1)')
    across.addColorStop(0.8, 'rgba(0,0,0,1)')
    across.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = across
    ctx.fillRect(0, 0, w, h)
  })

// Dark gradient for contact shadows where things meet the floor.
const contactAlpha = () =>
  canvasTexture(4, 64, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  })

const dotTexture = () =>
  canvasTexture(32, 32, (ctx) => {
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 32, 32)
  })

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

export function createDoorStage(canvas, host, flood, doors) {
  const mobile = Math.min(window.innerWidth, window.innerHeight) < 768
  let tier = pickTier()
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  const maxRatio = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 1.75)
  let pixelRatio = tier === 'low' ? Math.min(1, maxRatio) : maxRatio
  renderer.setPixelRatio(pixelRatio)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const scene = new THREE.Scene()
  const bg = new THREE.Color('#0c0907')
  scene.background = bg
  scene.fog = new THREE.Fog(bg, 8, 20)
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04)
  scene.environment = envTarget.texture
  scene.environmentIntensity = 0.22
  pmrem.dispose()

  const camera = new THREE.PerspectiveCamera(DOOR_MOTION.fovFrom, 1, 0.04, 60)
  const disposables = [envTarget]
  const keep = (item) => {
    disposables.push(item)
    return item
  }

  // Polished dark stone floor in front of the wall.
  const floor = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(40, 20)),
    keep(new THREE.MeshStandardMaterial({ color: '#2a221c', roughness: 0.3, metalness: 0.25 })),
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.z = 10
  floor.receiveShadow = true
  scene.add(floor)

  // Contact shadow along the foot of the wall.
  const contactTex = keep(contactAlpha())
  const contactMat = keep(new THREE.MeshBasicMaterial({ color: '#000', alphaMap: contactTex, transparent: true, opacity: 0.55, depthWrite: false }))
  const wallContact = new THREE.Mesh(keep(new THREE.PlaneGeometry(WALL_W, 0.7)), contactMat)
  wallContact.rotation.x = -Math.PI / 2
  wallContact.position.set(0, 0.002, 0.35)
  wallContact.renderOrder = 1
  scene.add(wallContact)

  // The bright room beyond the door, exactly the site's ivory.
  const room = new THREE.Mesh(
    keep(new THREE.BoxGeometry(WALL_W, WALL_H, 16)),
    keep(new THREE.MeshBasicMaterial({ color: IVORY, side: THREE.BackSide, fog: false, toneMapped: false })),
  )
  room.position.set(0, WALL_H / 2, -T - 8)
  scene.add(room)

  scene.add(new THREE.HemisphereLight('#8a7563', '#0a0807', 0.8))

  const key = new THREE.SpotLight('#ffd6a0', KEY_INTENSITY, 16, 0.52, 0.8, 2)
  key.position.set(0.5, 4.8, 3.6)
  key.target.position.set(0, 1.05, 0)
  key.shadow.mapSize.set(mobile ? 512 : 1024, mobile ? 512 : 1024)
  key.shadow.bias = -0.0005
  key.shadow.normalBias = 0.02
  scene.add(key, key.target)

  const fill = new THREE.PointLight('#c08a4c', 5, 9, 2)
  fill.position.set(-2.6, 1.3, 2.8)
  scene.add(fill)

  // Light from the room beyond. Off while the door is shut, it rises as the
  // door opens; the wall and the leaf shape it into a moving beam on the floor.
  const beam = new THREE.SpotLight(WARM, 0, 18, 0.9, 0.35, 1.5)
  beam.position.set(0, 2.1, -2.4)
  beam.target.position.set(0, 0, 4)
  beam.shadow.mapSize.set(mobile ? 512 : 1024, mobile ? 512 : 1024)
  beam.shadow.bias = -0.0005
  scene.add(beam, beam.target)

  const applyTier = () => {
    const shadows = tier === 'high'
    key.castShadow = shadows
    beam.castShadow = shadows
  }
  applyTier()

  // Additive light pool on the floor in front of the threshold.
  const poolTex = keep(lightPoolAlpha())
  const poolMat = keep(new THREE.MeshBasicMaterial({ color: WARM, alphaMap: poolTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))

  // Fine dust drifting in the beam.
  const dustCount = 120
  const dustPositions = new Float32Array(dustCount * 3)
  for (let i = 0; i < dustCount; i += 1) {
    dustPositions[i * 3] = (Math.random() - 0.5) * 1.8
    dustPositions[i * 3 + 1] = 0.1 + Math.random() * 2.1
    dustPositions[i * 3 + 2] = 0.1 + Math.random() * 2.6
  }
  const dustGeo = keep(new THREE.BufferGeometry())
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3))
  const dustMat = keep(new THREE.PointsMaterial({ color: WARM, size: 0.014, map: keep(dotTexture()), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
  const dust = new THREE.Points(dustGeo, dustMat)
  scene.add(dust)

  // Shared materials.
  const bump = keep(flutedBump())
  // Extruded caps use world x/y as UVs, so one repeat gives flutes FLUTE wide.
  bump.repeat.set(1 / FLUTE, 1)
  const wallMat = keep(new THREE.MeshStandardMaterial({ color: '#4a3c31', roughness: 0.8, metalness: 0, bumpMap: bump, bumpScale: 1.6 }))
  const cream = keep(new THREE.MeshStandardMaterial({ color: '#ebe3d5', roughness: 0.5 }))
  const lining = keep(new THREE.MeshStandardMaterial({ color: '#ebe3d5', roughness: 0.5, emissive: '#7a7266' }))
  const bronze = keep(new THREE.MeshStandardMaterial({ color: '#c39a5e', roughness: 0.28, metalness: 0.9 }))
  const skirt = keep(new THREE.MeshStandardMaterial({ color: '#2a221c', roughness: 0.4, metalness: 0.3 }))

  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const loader = new THREE.TextureLoader()
  const textures = new Map()
  const loadTexture = (src) => {
    if (!textures.has(src)) {
      const texture = loader.load(src, () => renderer.initTexture(texture))
      texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = anisotropy
      textures.set(src, texture)
    }
    return textures.get(src)
  }
  doors.forEach((door) => loadTexture(door.src))

  // Leaf materials are cached for the stage's lifetime: disposing them would
  // let three.js free their shader program and recompile it on the next door.
  const materials = new Map()
  const cached = (id, make) => {
    if (!materials.has(id)) materials.set(id, make())
    return materials.get(id)
  }

  let doorway = null

  function disposeDoorway() {
    if (!doorway) return
    scene.remove(doorway.group)
    doorway.group.traverse((obj) => {
      if (obj.isMesh) obj.geometry.dispose()
    })
    doorway = null
  }

  function buildDoorway(door, variant) {
    disposeDoorway()
    const group = new THREE.Group()
    const leafW = H * door.ratio // clear opening = leaf width, no gaps
    const W = leafW + 2 * LINING
    const Ho = H + LINING

    const box = (w, h, d, material, x, y, z, parent = group) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      parent.add(mesh)
      return mesh
    }
    // The wall is one solid with the doorway cut out of it: no joints, so
    // no hairline seam can ever let the bright room show through.
    const side = (WALL_W - W) / 2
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
    const wall = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, { depth: T, bevelEnabled: false, curveSegments: 1 }), wallMat)
    wall.position.z = -T
    wall.castShadow = true
    wall.receiveShadow = true
    group.add(wall)
    // Threshold plate filling the cut below floor level.
    box(W, 0.1, T, lining, 0, -0.05, -T / 2)

    // Each lining reaches 1 cm into the wall (hidden behind the casing), so
    // the joints are closed too. Lit from the room beyond, never dull grey.
    const tuck = 0.01
    box(LINING + tuck, Ho + tuck, T, lining, -W / 2 + (LINING - tuck) / 2, (Ho + tuck) / 2, -T / 2)
    box(LINING + tuck, Ho + tuck, T, lining, W / 2 - (LINING - tuck) / 2, (Ho + tuck) / 2, -T / 2)
    box(W - 2 * LINING, LINING + tuck, T, lining, 0, Ho - (LINING - tuck) / 2, -T / 2)

    // Door stops in front of the leaf: they overlap its edges, so no gap or
    // light ever shows round a closed door, and it can swing away freely.
    const stopZ = LEAF_FRONT + STOP_D / 2
    box(STOP_W, H, STOP_D, lining, -leafW / 2 + STOP_W / 2, H / 2, stopZ)
    box(STOP_W, H, STOP_D, lining, leafW / 2 - STOP_W / 2, H / 2, stopZ)
    box(leafW, STOP_W, STOP_D, lining, 0, H - STOP_W / 2, stopZ)

    // Casing (architrave) with a bronze bead on its inner edge.
    const casingH = Ho + CASING
    box(CASING, casingH, 0.035, cream, -W / 2 - CASING / 2, casingH / 2, 0.0175)
    box(CASING, casingH, 0.035, cream, W / 2 + CASING / 2, casingH / 2, 0.0175)
    box(W + 2 * CASING, CASING, 0.035, cream, 0, Ho + CASING / 2, 0.0175)
    box(0.016, Ho + 0.016, 0.045, bronze, -W / 2 - 0.008, (Ho + 0.016) / 2, 0.0225)
    box(0.016, Ho + 0.016, 0.045, bronze, W / 2 + 0.008, (Ho + 0.016) / 2, 0.0225)
    box(W + 0.032, 0.016, 0.045, bronze, 0, Ho + 0.008, 0.0225)
    box(side - CASING, 0.14, 0.025, skirt, -(W / 2 + CASING + (side - CASING) / 2), 0.07, 0.0125)
    box(side - CASING, 0.14, 0.025, skirt, W / 2 + CASING + (side - CASING) / 2, 0.07, 0.0125)

    // Threshold light pool, shaped from the opening out across the floor.
    const poolGeo = new THREE.BufferGeometry()
    const near = W / 2
    const far = W * 1.6
    const reach = 4.4
    poolGeo.setAttribute('position', new THREE.Float32BufferAttribute([-near, 0.003, 0, near, 0.003, 0, -far, 0.003, reach, far, 0.003, reach], 3))
    poolGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2))
    poolGeo.setIndex([0, 2, 1, 1, 2, 3])
    const pool = new THREE.Mesh(poolGeo, poolMat)
    pool.renderOrder = 2
    group.add(pool)

    const edge = cached(`edge|${door.edge}`, () => new THREE.MeshStandardMaterial({ color: door.edge, roughness: 0.55 }))
    const base = loadTexture(door.src)

    // A leaf hangs from a pivot on its back face, like a real inward-opening
    // door, so the hinge edge never cuts into the jamb as it swings.
    const makeLeaf = (width, pivotX, centerOffset, slice) => {
      const id = `${door.src}|${slice || 'whole'}`
      const map = cached(`map|${id}`, () => {
        if (!slice) return base
        const half = base.clone()
        half.repeat.set(0.5, 1)
        half.offset.set(slice === 'left' ? 0 : 0.5, 0)
        return half
      })
      const front = cached(`front|${id}`, () => new THREE.MeshStandardMaterial({ map, roughness: 0.42 }))
      const back = cached(`back|${id}`, () => new THREE.MeshStandardMaterial({ map, roughness: 0.5, color: '#e8e2d9' }))
      const pivot = new THREE.Group()
      pivot.position.set(pivotX, 0, LEAF_FRONT - LEAF_D)
      const geometry = new RoundedBoxGeometry(width, H - 0.004, LEAF_D, 2, 0.004)
      const mesh = new THREE.Mesh(geometry, [edge, edge, edge, edge, front, back])
      mesh.position.set(centerOffset, H / 2 - 0.002, LEAF_D / 2)
      mesh.castShadow = true
      mesh.receiveShadow = true
      pivot.add(mesh)
      group.add(pivot)
      return pivot
    }

    const leaves = []
    let hingeSign = 1
    if (variant === 'double') {
      const half = leafW / 2
      leaves.push(makeLeaf(half, -leafW / 2, half / 2, 'left'))
      const right = makeLeaf(half, leafW / 2, -half / 2, 'right')
      // Astragal: a bronze strip on the right leaf that covers the meeting seam.
      box(0.022, H - 0.05, 0.008, bronze, -half, H / 2 - 0.01, LEAF_D + 0.004, right)
      leaves.push(right)
    } else if (variant === 'pivot') {
      const axis = -leafW / 2 + leafW * 0.28
      leaves.push(makeLeaf(leafW, axis, -axis, null))
    } else if (variant === 'slide') {
      leaves.push(makeLeaf(leafW, 0, 0, null))
    } else {
      hingeSign = door.hinge === 'left' ? 1 : -1
      leaves.push(makeLeaf(leafW, hingeSign * -leafW / 2, hingeSign * leafW / 2, null))
    }

    scene.add(group)
    doorway = { group, leaves, leafW, W, variant, hingeSign, key: `${variant}|${door.src}` }
  }

  // Camera distance that frames door and casing on any screen shape,
  // portrait phones included.
  const restDistance = () => {
    const vertical = Math.max((H + CASING + 0.3) / 0.8, (doorway.W + 2 * CASING + 0.35) / (0.86 * camera.aspect))
    return vertical / (2 * Math.tan(deg(DOOR_MOTION.fovFrom / 2)))
  }
  const lookY = (H + CASING) / 2 + 0.02
  const tmp = new THREE.Vector3()

  // A gentle three-quarter angle per style, so depth reads as real 3D.
  const restPose = () => {
    const d = restDistance()
    switch (doorway.variant) {
      case 'double': return [0, 1.0, d]
      case 'pivot': return [-0.45, 1.4, d]
      case 'slide': return [0.45, 1.35, d]
      default: return [doorway.hingeSign * 0.45, 1.38, d]
    }
  }
  // Where each style's camera starts its dolly-in.
  const startOffset = () => {
    switch (doorway.variant) {
      case 'double': return [0, -0.25]
      case 'pivot': return [-0.35, 0.1]
      case 'slide': return [0.35, 0]
      default: return [doorway.hingeSign * 0.25, 0.08]
    }
  }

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
    const { variant, leaves, leafW, hingeSign } = doorway
    const tl = DOOR_TIMELINE

    // Latch release: the leaf gives a touch, then the spring swing.
    const nudge = Math.sin(Math.PI * progress(ms, tl.handle)) * deg(DOOR_MOTION.handleNudge)
    const open = ease.spring(progress(ms, tl.open))
    const lightUp = ease.outCubic(progress(ms, [tl.open[0], tl.open[0] + 380]))
    if (variant === 'double') {
      leaves[0].rotation.y = deg(DOOR_MOTION.openAngle) * open + nudge
      leaves[1].rotation.y = -(deg(DOOR_MOTION.openAngle) * open + nudge)
    } else if (variant === 'pivot') {
      leaves[0].rotation.y = deg(DOOR_MOTION.pivotAngle) * open + nudge
    } else if (variant === 'slide') {
      leaves[0].position.x = -(leafW + LINING + 0.02) * open - nudge * 0.4
    } else {
      leaves[0].rotation.y = hingeSign * (deg(DOOR_MOTION.openAngle) * open + nudge)
    }

    // Camera: slow dolly-in through cover and open, then the push-through.
    const rest = restPose()
    const [ox, oy] = startOffset()
    const approach = ease.outCubic(progress(ms, [tl.cover[0], tl.push[0]]))
    const push = ease.inOutCubic(progress(ms, tl.push))
    const endX = variant === 'pivot' ? leafW * 0.14 : 0
    const ax = lerp(rest[0] + ox, rest[0] * 0.7, approach)
    const ay = lerp(rest[1] + oy, rest[1], approach)
    const az = lerp(rest[2] + DOOR_MOTION.dollyFrom, rest[2] - 0.3, approach)
    // A small "click" shake as the latch lets go.
    const click = progress(ms, [tl.handle[0] + 40, tl.handle[1] + 60])
    const shake = click > 0 && click < 1 ? Math.sin(click * Math.PI * 5) * (1 - click) * 0.004 : 0
    setCamera(
      lerp(ax, endX, push),
      lerp(ay, 1.25, push) + shake,
      lerp(az, -2.6, push),
      lerp(0, endX, push),
      lerp(lookY, 1.25, push),
      lerp(0, -12, push),
      lerp(DOOR_MOTION.fovFrom, DOOR_MOTION.fovTo, push),
    )

    key.intensity = KEY_INTENSITY * ease.outCubic(progress(ms, [0, 300]))
    beam.intensity = BEAM_INTENSITY * lightUp
    poolMat.opacity = 0.34 * lightUp * (1 - push * 0.5)
    dust.visible = tier === 'high'
    dustMat.opacity = 0.75 * lightUp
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

  // Adaptive quality. Within a transition the pixel ratio steps down when
  // frames run slow (no shader rebuild); if the first frames average under
  // ~40 fps, the low tier (no shadows, no dust) is kept for later transitions.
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

  const ensureDoorway = (sceneInfo) => {
    const variant = sceneInfo?.variant ?? 'single'
    const door = sceneInfo?.door ?? doors[0]
    if (!doorway || doorway.key !== `${variant}|${door.src}`) buildDoorway(door, variant)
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
    // Render the frame at `ms` of the timeline (visual checks).
    renderAt(sceneInfo, ms) {
      resize()
      ensureDoorway(sceneInfo)
      cancelAnimationFrame(raf)
      state = null
      fromOpacity = 0
      pose(ms)
      renderer.render(scene, camera)
    },
    // Compile every shader, upload textures and let the browser set up the
    // canvas layer before the first transition: each style is drawn for one
    // real frame while the overlay is shown at 1 % opacity (invisible), so
    // nothing is left to do lazily when the first door opens.
    warm(sample, done) {
      resize()
      // Every style once, then every door photo once.
      const jobs = ['double', 'single', 'pivot', 'slide'].map((style) => [style, style === 'double' ? sample.double : sample.single])
      doors.forEach((door) => jobs.push([door.ratio > 0.5 ? 'double' : 'single', door]))
      renderer.compile(scene, camera)
      let index = 0
      const step = () => {
        if (index < jobs.length) {
          const [style, door] = jobs[index]
          buildDoorway(door, style)
          // Draw everything (no frustum culling) at the opening and the
          // mid-swing poses, so every program is linked and first-used now.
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
      step()
    },
    stats: () => ({ ...stats, tier, pixelRatio }),
    dispose() {
      cancelAnimationFrame(raf)
      disposeDoorway()
      materials.forEach((item) => item.dispose())
      textures.forEach((texture) => texture.dispose())
      disposables.forEach((item) => item.dispose())
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
