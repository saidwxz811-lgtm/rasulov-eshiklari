// Close-up sheet of every 3D handle, shut (330 ms) and with the lever pressed
// (440 ms), to check that the hardware covers the handle drawn in the photo.
//
//   npm run dev            (in another terminal)
//   node scripts/door-fx/handles-sheet.mjs [out=door-fx-handles.jpg]
//
// The handle is found by rendering the same frame again with the hardware in
// another finish: only the hardware differs between the two images.
// Drives the dev-only #/__doorfx page with playwright-core and the installed
// Edge (or set BROWSER=path to Chrome/Chromium); joins the crops with sharp.
import sharp from 'sharp'
import { chromium } from 'playwright-core'

const out = process.argv[2] ?? 'door-fx-handles.jpg'
const url = process.env.DOORFX_URL ?? 'http://localhost:5173/#/__doorfx'
const executablePath = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const W = 1280
const H = 730
const CROP = { width: 150, height: 130 }
const ZOOM = 2
const COLS = 4

const browser = await chromium.launch({ executablePath, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: W, height: 800 } })
await page.goto(url)
await page.waitForFunction(() => window.__doorfx, null, { timeout: 60000 })
await page.waitForTimeout(1200)
const scenes = await page.evaluate(() => window.__doorfx.scenes)
const grab = () => page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: W, height: H } })

const tileW = CROP.width * ZOOM * 2 + 4
const tileH = CROP.height * ZOOM + 16
const tiles = []
for (let i = 0; i < scenes.length; i += 1) {
  const shots = []
  for (const ms of [330, 440]) {
    await page.evaluate(([i, t]) => window.__doorfx.show(i, t), [i, ms])
    shots.push(await grab())
  }
  await page.evaluate((i) => {
    const s = window.__doorfx.scenes[i]
    const [finish, shape] = (s.handleStyle ?? 'gold-square').split('-')
    window.__doorfx.stage.renderAt({ ...s, handleStyle: `${finish === 'gold' ? 'black' : 'gold'}-${shape}` }, 330)
  }, i)
  const [a, b] = await Promise.all([shots[0], await grab()].map((s) => sharp(s).removeAlpha().raw().toBuffer()))
  let x0 = W, x1 = 0, y0 = H, y1 = 0
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const k = (y * W + x) * 3
      if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 60) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      }
    }
  }
  const cx = x1 > x0 ? (x0 + x1) / 2 : W / 2
  const top = y1 > y0 ? y0 - 22 : H * 0.45
  const box = {
    left: Math.min(W - CROP.width, Math.max(0, Math.round(cx - CROP.width / 2))),
    top: Math.min(H - CROP.height, Math.max(0, Math.round(top))),
    ...CROP,
  }
  const crops = await Promise.all(shots.map((s) => sharp(s).extract(box).resize(CROP.width * ZOOM, CROP.height * ZOOM).toBuffer()))
  const s = scenes[i]
  const caption = `${i + 1}. ${s.image.split('/').pop()} ${s.handleStyle ?? ''} ${s.leaves === 2 ? '2 tabaqa' : s.handleSide}`
  const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tileW}" height="16"><rect width="100%" height="100%" fill="#111"/><text x="4" y="12" font-family="Arial" font-size="11" fill="#fff">${caption}</text></svg>`)
  tiles.push(await sharp({ create: { width: tileW, height: tileH, channels: 3, background: '#111' } })
    .composite([
      { input: crops[0], left: 0, top: 0 },
      { input: crops[1], left: CROP.width * ZOOM + 4, top: 0 },
      { input: label, left: 0, top: CROP.height * ZOOM },
    ])
    .png().toBuffer())
  process.stdout.write('.')
}
await browser.close()

const rows = Math.ceil(tiles.length / COLS)
await sharp({ create: { width: COLS * (tileW + 6), height: rows * (tileH + 4), channels: 3, background: '#000' } })
  .composite(tiles.map((input, i) => ({ input, left: (i % COLS) * (tileW + 6), top: Math.floor(i / COLS) * (tileH + 4) })))
  .jpeg({ quality: 82 })
  .toFile(out)
console.log(`\n${scenes.length} handles -> ${out}`)
