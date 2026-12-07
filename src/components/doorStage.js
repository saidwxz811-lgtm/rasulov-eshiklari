// Real-time 3D door scene (three.js) used for page transitions.
// A dark fluted wall with a recessed doorway, cream casing with a bronze bead,
// a solid door leaf (photo of the shop's own door on both faces, wood edges),
// a warm key light from above and a bright room behind the wall whose light
// spills across the floor as the door opens. The camera then walks through.
// Loaded lazily, so three.js never weighs on the first page load.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

const H = 2.2 // door leaf height (m)
const T = 0.34 // wall thickness
const LEAF_D = 0.05 // leaf thickness
const LEAF_Z = -0.07 // leaf centre, set back into the jamb
const LINING = 0.03
const CASING = 0.12
const WALL_W = 18
const WALL_H = 9
const FLUTE = 0.11 // width of one wall flute
const FOV = 36
const IVORY = '#f5f2ec'
const KEY_INTENSITY = 150

const clamp01 = (v) => Math.min(1, Math.max(0, v))
const seg = (t, a, b) => clamp01((t - a) / (b - a))
const lerp = (a, b, t) => a + (b - a) * t
const inOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const out = (t) => 1 - Math.pow(1 - t, 3)
const outQuint = (t) => 1 - Math.pow(1 - t, 5)
const deg = THREE.MathUtils.degToRad

function flutedBumpTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 2
  const ctx = canvas.getContext('2d')
  const image = ctx.createImageData(64, 2)
  for (let x = 0; x < 64; x += 1) {
    // Rounded flute with a narrow groove at each edge.
    const v = Math.round(Math.pow(Math.sin((Math.PI * (x + 0.5)) / 64), 0.45) * 255)
    for (let y = 0; y < 2; y += 1) {
      const i = (y * 64 + x) * 4
      image.data[i] = image.data[i + 1] = image.data[i + 2] = v
      image.data[i + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  return texture
}

export function createDoorStage(canvas, host, doors) {
  const mobile = Math.min(window.innerWidth, window.innerHeight) < 768
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  // Resolution adapts: if frames come in slowly, the pixel ratio steps down.
  let pixelRatio = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 1.75)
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
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environmentIntensity = 0.22
  pmrem.dispose()

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.04, 60)

  // Polished dark stone floor in front of the wall.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 20),
    new THREE.MeshStandardMaterial({ color: '#2a221c', roughness: 0.24, metalness: 0.25 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.z = 10
  floor.receiveShadow = true
  scene.add(floor)

  // The bright room beyond the door, the same ivory as the site background.
  const room = new THREE.Mesh(
    new THREE.BoxGeometry(WALL_W, WALL_H, 16),
    new THREE.MeshBasicMaterial({ color: IVORY, side: THREE.BackSide, fog: false, toneMapped: false }),
  )
  room.position.set(0, WALL_H / 2, -T - 8)
  scene.add(room)

  scene.add(new THREE.HemisphereLight('#8a7563', '#0a0807', 0.8))

  const key = new THREE.SpotLight('#ffd6a0', KEY_INTENSITY, 16, 0.52, 0.8, 2)
  key.position.set(0.5, 4.8, 3.6)
  key.target.position.set(0, 1.05, 0)
  key.castShadow = true
  key.shadow.mapSize.set(mobile ? 512 : 1024, mobile ? 512 : 1024)
  key.shadow.bias = -0.0005
  key.shadow.normalBias = 0.02
  scene.add(key, key.target)

  const fill = new THREE.PointLight('#c08a4c', 5, 9, 2)
  fill.position.set(-2.6, 1.3, 2.8)
  scene.add(fill)

  // Light from the room beyond: blocked by the wall and the closed door,
  // it spreads across the floor as the doorway opens.
  const beam = new THREE.SpotLight('#fff1dc', 160, 18, 0.9, 0.35, 1.5)
  beam.position.set(0, 2.1, -2.4)
  beam.target.position.set(0, 0, 4)
  beam.castShadow = true
  beam.shadow.mapSize.set(mobile ? 512 : 1024, mobile ? 512 : 1024)
  beam.shadow.bias = -0.0005
  scene.add(beam, beam.target)

  // Shared materials.
  const bump = flutedBumpTexture()
  const wallBase = { color: '#4a3c31', roughness: 0.8, metalness: 0, bumpMap: bump, bumpScale: 1.6 }
  const cream = new THREE.MeshStandardMaterial({ color: '#ebe3d5', roughness: 0.5 })
  const bronze = new THREE.MeshStandardMaterial({ color: '#c39a5e', roughness: 0.28, metalness: 0.9 })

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

  let doorway = null

  function disposeDoorway() {
    if (!doorway) return
    scene.remove(doorway.group)
    doorway.group.traverse((obj) => {
      if (obj.isMesh) obj.geometry.dispose()
    })
    doorway.owned.forEach((item) => item.dispose())
    doorway = null
  }

  function buildDoorway(door, variant) {
    disposeDoorway()
    const group = new THREE.Group()
    const owned = []
    const leafW = H * door.ratio
    const W = leafW + 2 * LINING + 0.008
    const Ho = H + LINING + 0.004

    const box = (w, h, d, material, x, y, z) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      group.add(mesh)
      return mesh
    }
    // Each wall piece gets flutes aligned to world x, so they line up across the opening.
    const wallMaterial = (width, left) => {
      const map = bump.clone()
      map.repeat.set(width / FLUTE, 1)
      map.offset.set((((left / FLUTE) % 1) + 1) % 1, 0)
      const material = new THREE.MeshStandardMaterial({ ...wallBase, bumpMap: map })
      owned.push(map, material)
      return material
    }

    const side = (WALL_W - W) / 2
    box(side, WALL_H, T, wallMaterial(side, -WALL_W / 2), -(W / 2 + side / 2), WALL_H / 2, -T / 2)
    box(side, WALL_H, T, wallMaterial(side, W / 2), W / 2 + side / 2, WALL_H / 2, -T / 2)
    box(W, WALL_H - Ho, T, wallMaterial(W, -W / 2), 0, Ho + (WALL_H - Ho) / 2, -T / 2)

    // Jamb lining.
    box(LINING, Ho, T, cream, -W / 2 + LINING / 2, Ho / 2, -T / 2)
    box(LINING, Ho, T, cream, W / 2 - LINING / 2, Ho / 2, -T / 2)
    box(W, LINING, T, cream, 0, Ho - LINING / 2, -T / 2)

    // Casing (architrave) with a bronze bead on its inner edge.
    const casingH = Ho + CASING
    box(CASING, casingH, 0.035, cream, -W / 2 - CASING / 2, casingH / 2, 0.0175)
    box(CASING, casingH, 0.035, cream, W / 2 + CASING / 2, casingH / 2, 0.0175)
    box(W + 2 * CASING, CASING, 0.035, cream, 0, Ho + CASING / 2, 0.0175)
    box(0.016, Ho + 0.016, 0.045, bronze, -W / 2 - 0.008, (Ho + 0.016) / 2, 0.0225)
    box(0.016, Ho + 0.016, 0.045, bronze, W / 2 + 0.008, (Ho + 0.016) / 2, 0.0225)
    box(W + 0.032, 0.016, 0.045, bronze, 0, Ho + 0.008, 0.0225)
    // Skirting along the wall on both sides of the door.
    const skirtMat = new THREE.MeshStandardMaterial({ color: '#2a221c', roughness: 0.4, metalness: 0.3 })
    owned.push(skirtMat)
    box(side - CASING, 0.14, 0.025, skirtMat, -(W / 2 + CASING + (side - CASING) / 2), 0.07, 0.0125)
    box(side - CASING, 0.14, 0.025, skirtMat, W / 2 + CASING + (side - CASING) / 2, 0.07, 0.0125)

    const edge = new THREE.MeshStandardMaterial({ color: door.edge, roughness: 0.55 })
    owned.push(edge)
    const base = loadTexture(door.src)

    // A leaf hangs from a pivot group so it can swing about its hinge.
    const makeLeaf = (width, pivotX, centerOffset, slice) => {
      let map = base
      if (slice) {
        map = base.clone()
        map.repeat.set(0.5, 1)
        map.offset.set(slice === 'left' ? 0 : 0.5, 0)
        owned.push(map)
      }
      const front = new THREE.MeshStandardMaterial({ map, roughness: 0.42 })
      const back = new THREE.MeshStandardMaterial({ map, roughness: 0.5, color: '#e8e2d9' })
      owned.push(front, back)
      const pivot = new THREE.Group()
      pivot.position.set(pivotX, 0, LEAF_Z)
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, H, LEAF_D), [edge, edge, edge, edge, front, back])
      mesh.position.set(centerOffset, H / 2, 0)
      mesh.castShadow = true
      mesh.receiveShadow = true
      pivot.add(mesh)
      group.add(pivot)
      return pivot
    }

    const leaves = []
    let hingeSign = 1
    if (variant === 'double') {
      leaves.push(makeLeaf(leafW / 2 - 0.002, -leafW / 2, leafW / 4, 'left'))
      leaves.push(makeLeaf(leafW / 2 - 0.002, leafW / 2, -leafW / 4, 'right'))
    } else if (variant === 'pivot') {
      const axis = -leafW / 2 + leafW * 0.28
      leaves.push(makeLeaf(leafW, axis, -axis, null))
    } else if (variant === 'slide') {
      leaves.push(makeLeaf(leafW, 0, 0, null))
    } else {
      hingeSign = door.hinge === 'left' ? 1 : -1
      const x = hingeSign * -leafW / 2
      leaves.push(makeLeaf(leafW, x, hingeSign * leafW / 2, null))
    }

    scene.add(group)
    doorway = { group, owned, leaves, leafW, W, variant, hingeSign, key: `${variant}|${door.src}` }
  }

  // Camera distance that frames the door and casing on any screen shape.
  const restDistance = () => {
    const vertical = Math.max((H + CASING + 0.3) / 0.8, (doorway.W + 2 * CASING + 0.35) / (0.86 * camera.aspect))
    return vertical / (2 * Math.tan(deg(FOV / 2)))
  }

  const lookY = (H + CASING) / 2 + 0.02
  const tmp = new THREE.Vector3()

  function setCamera(x, y, z, lx, ly, lz, fov = FOV) {
    camera.position.set(x, y, z)
    if (camera.fov !== fov) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    camera.lookAt(tmp.set(lx, ly, lz))
  }

  // Resting viewpoint: a three-quarter angle so the depth of the jamb, the
  // casing and the leaf edge read as real 3D, different for each style.
  const restPose = () => {
    const d = restDistance()
    switch (doorway.variant) {
      case 'double': return [0, 0.9, d * 0.97] // low hero angle, looking up
      case 'pivot': return [-0.75, 1.45, d]
      case 'slide': return [0.7, 1.35, d]
      default: return [doorway.hingeSign * 0.7, 1.4, d] // from the handle side
    }
  }

  function poseCover(t) {
    const d = restDistance()
    const rest = restPose()
    let start
    let k = outQuint(t)
    switch (doorway.variant) {
      case 'double': // crane up from the floor
        start = [0, 0.3, d + 2.6]
        k = inOut(t)
        break
      case 'pivot': {
        // orbit in from the left
        const a = deg(-42)
        start = [Math.sin(a) * (d + 1.2), 1.8, Math.cos(a) * (d + 1.2)]
        break
      }
      case 'slide': // track in from the side
        start = [3.6, 1.35, d + 0.8]
        k = inOut(t)
        break
      default: // dolly in while swinging round
        start = [-doorway.hingeSign * 1.6, 1.6, d + 4]
    }
    setCamera(lerp(start[0], rest[0], k), lerp(start[1], rest[1], k), lerp(start[2], rest[2], k), 0, lookY, 0)
    doorway.leaves.forEach((leaf) => {
      leaf.rotation.y = 0
      if (doorway.variant === 'slide') leaf.position.x = 0
    })
    key.intensity = KEY_INTENSITY * out(seg(t, 0.05, 0.75))
    host.style.opacity = String(out(seg(t, 0, 0.5)))
  }

  function poseReveal(t) {
    const { variant, leaves, leafW, hingeSign } = doorway
    const open = inOut(seg(t, 0.02, 0.56))
    if (variant === 'double') {
      leaves[0].rotation.y = deg(100) * open
      leaves[1].rotation.y = -deg(100) * open
    } else if (variant === 'pivot') {
      leaves[0].rotation.y = deg(90) * open
    } else if (variant === 'slide') {
      leaves[0].position.x = -(leafW + LINING + 0.02) * inOut(seg(t, 0.02, 0.5))
    } else {
      const kick = Math.sin(Math.PI * seg(t, 0, 0.16)) * deg(3)
      leaves[0].rotation.y = hingeSign * (deg(105) * open - kick)
    }

    // A slow drift while the door opens, then the walk through the doorway.
    const rest = restPose()
    const drift = out(seg(t, 0, 0.35))
    const walk = inOut(seg(t, 0.3, 0.97))
    const endX = variant === 'pivot' ? leafW * 0.14 : 0
    const sx = lerp(rest[0], rest[0] * 0.75, drift)
    const sz = lerp(rest[2], rest[2] - 0.35, drift)
    setCamera(lerp(sx, endX, walk), lerp(rest[1], 1.2, walk), lerp(sz, -3.4, walk), lerp(0, endX, walk), lerp(lookY, 1.2, walk), lerp(0, -12, walk), lerp(FOV, 50, walk))
    key.intensity = KEY_INTENSITY
    host.style.opacity = String(1 - seg(t, 0.88, 1))
  }

  let state = null
  let raf = 0

  function resize() {
    const width = window.innerWidth
    const height = window.innerHeight
    const size = renderer.getSize(new THREE.Vector2())
    if (size.x !== width || size.y !== height) renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }

  let lastFrame = 0
  let slowFrames = 0
  function adapt(now) {
    const delta = now - lastFrame
    lastFrame = now
    if (delta > 0 && delta < 400) slowFrames = delta > 30 ? slowFrames + 1 : Math.max(0, slowFrames - 1)
    if (slowFrames >= 4 && pixelRatio > 0.6) {
      slowFrames = 0
      pixelRatio = Math.max(0.6, pixelRatio * 0.75)
      renderer.setPixelRatio(pixelRatio)
      renderer.setSize(window.innerWidth, window.innerHeight, false)
    }
  }

  function frame(now) {
    if (!state) return
    adapt(now)
    const t = clamp01((now - state.start) / state.duration)
    if (state.phase === 'cover') poseCover(t)
    else poseReveal(t)
    renderer.render(scene, camera)
    raf = requestAnimationFrame(frame)
  }

  return {
    play(phase, sceneInfo, duration) {
      resize()
      const variant = sceneInfo?.variant ?? 'single'
      const door = sceneInfo?.door ?? doors[0]
      if (!doorway || phase === 'cover' || doorway.key !== `${variant}|${door.src}`) buildDoorway(door, variant)
      cancelAnimationFrame(raf)
      state = { phase, start: performance.now(), duration }
      frame(state.start)
    },
    // Render one frame of a phase at progress t (0..1); used for visual checks.
    renderAt(phase, sceneInfo, t) {
      resize()
      const variant = sceneInfo?.variant ?? 'single'
      const door = sceneInfo?.door ?? doors[0]
      if (!doorway || doorway.key !== `${variant}|${door.src}`) buildDoorway(door, variant)
      cancelAnimationFrame(raf)
      state = null
      if (phase === 'cover') poseCover(t)
      else poseReveal(t)
      renderer.render(scene, camera)
    },
    stop() {
      cancelAnimationFrame(raf)
      state = null
      host.style.opacity = '0'
    },
    // Compile shaders and upload textures ahead of the first transition.
    warm(door) {
      resize()
      buildDoorway(door, 'double')
      poseCover(1)
      host.style.opacity = '0'
      renderer.compile(scene, camera)
      renderer.render(scene, camera)
    },
    dispose() {
      cancelAnimationFrame(raf)
      disposeDoorway()
      textures.forEach((texture) => texture.dispose())
      bump.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
