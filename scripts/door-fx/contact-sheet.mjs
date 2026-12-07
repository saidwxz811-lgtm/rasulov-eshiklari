// Contact sheet of the door transition: every product (and colour) at one
// or more moments of the timeline, on one image, for a visual check of
// hinges, handles, two-leaf doors and the right door per product.
//
//   npm run dev            (in another terminal)
//   node scripts/door-fx/contact-sheet.mjs [ms=900] [out=door-fx-contact.jpg]
//
// `ms` may list several moments, e.g. 330,900 (shut, then opening): each
// door's frames then sit side by side.
//
// Drives the dev-only #/__doorfx page with playwright-core and the installed
// Edge (or set BROWSER=path to Chrome/Chromium); joins the frames with sharp.
import sharp from 'sharp'
import { chromium } from 'playwright-core'

const moments = String(process.argv[2] ?? 900).split(',').map(Number)
const out = process.argv[3] ?? 'door-fx-contact.jpg'
const url = process.env.DOORFX_URL ?? 'http://localhost:5173/#/__doorfx'
const executablePath = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const W = 1280
const H = 760
const TW = 320
const TH = 210 // thumbnail + caption
const COLS = moments.length > 1 ? 3 : 6

const browser = await chromium.launch({ executablePath, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: W, height: 800 } })
await page.goto(url)
await page.waitForFunction(() => window.__doorfx, null, { timeout: 60000 })
await page.waitForTimeout(1200)
const scenes = await page.evaluate(() => window.__doorfx.scenes)

const tiles = []
for (let i = 0; i < scenes.length; i += 1) {
  const frames = []
  let ready = true
  for (const ms of moments) {
    ready = (await page.evaluate(([i, t]) => window.__doorfx.show(i, t), [i, ms])) && ready
    const shot = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: W, height: H } })
    frames.push(await sharp(shot).resize(TW, 190).toBuffer())
  }
  const s = scenes[i]
  const caption = `${i + 1}. ${s.id} · ${s.color || '-'} · ${s.leaves === 2 ? '2 tabaqa' : `tutqich ${s.handleSide === 'left' ? 'chapda' : "o'ngda"}`}${ready ? '' : ' · (fallback)'}`
  const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TW * moments.length}" height="${TH - 190}"><rect width="100%" height="100%" fill="#111"/><text x="6" y="14" font-family="Arial" font-size="12" fill="#f5f2ec">${caption.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text></svg>`)
  tiles.push(await sharp({ create: { width: TW * moments.length, height: TH, channels: 3, background: '#111' } })
    .composite([...frames.map((input, k) => ({ input, top: 0, left: k * TW })), { input: label, top: 190, left: 0 }]).png().toBuffer())
  process.stdout.write('.')
}
await browser.close()

const rows = Math.ceil(tiles.length / COLS)
const TILE = TW * moments.length + (moments.length > 1 ? 8 : 0)
await sharp({ create: { width: COLS * TILE, height: rows * TH, channels: 3, background: '#000' } })
  .composite(tiles.map((input, i) => ({ input, left: (i % COLS) * TILE, top: Math.floor(i / COLS) * TH })))
  .jpeg({ quality: 82 })
  .toFile(out)
console.log(`\n${tiles.length} doors at ${moments.join(' + ')} ms -> ${out}`)
