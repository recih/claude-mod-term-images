// Screenshots promo/index.html frame by frame with a local Chrome (puppeteer-core).
//
//   node promo/capture.cjs --lang en --fps 30 --scale 1.5 --out frames/en
//   node promo/capture.cjs --lang zh --times 2,6,10 --out stills
//
// Each frame is drawn by renderAt(t), so the frames are exact whatever the
// machine's speed. CHROME picks the browser; puppeteer-core is found on NODE_PATH.
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const puppeteer = require('puppeteer-core')

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => (arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs), []),
)
const lang = args.lang ?? 'en'
const fps = Number(args.fps ?? 30)
const scale = Number(args.scale ?? 1)
const out = path.resolve(args.out ?? `frames/${lang}`)
const chrome =
  process.env.CHROME ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(
    one => fs.existsSync(one),
  )

;(async () => {
  fs.mkdirSync(out, { recursive: true })
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--hide-scrollbars', '--force-color-profile=srgb'] })
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: scale })
  const url = pathToFileURL(path.join(__dirname, 'index.html'))
  url.search = `?capture=1&lang=${lang}`
  await page.goto(url.href, { waitUntil: 'load' })
  await page.evaluate(() => window.ready)
  const duration = await page.evaluate(() => window.DURATION)
  const times = args.times ? args.times.split(',').map(Number) : Array.from({ length: Math.round(duration * fps) }, (_, i) => i / fps)
  const stage = await page.$('#stage')
  for (const [i, t] of times.entries()) {
    await page.evaluate(at => window.renderAt(at), t)
    const name = args.times ? `t${String(t).replace('.', '_')}.png` : `${String(i).padStart(5, '0')}.png`
    await stage.screenshot({ path: path.join(out, name) })
    if (!args.times && i % fps === 0) process.stdout.write(`\r${lang}: ${Math.round(t)}s / ${duration}s`)
  }
  process.stdout.write(`\n${times.length} frame(s) in ${out}\n`)
  await browser.close()
})().catch(error => {
  console.error(error)
  process.exit(1)
})
