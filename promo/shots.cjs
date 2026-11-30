// Takes the screenshots the promo shows, of promo/shots/*.html, into
// promo/assets/<lang>/: the phone screenshot pasted (the bug), the design
// mock Claude reads, and the two screenshots Claude takes after its fix.
//
//   node promo/shots.cjs [en|zh ...]
//
// puppeteer-core on NODE_PATH; CHROME picks the browser.
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const puppeteer = require('puppeteer-core')

const chrome =
  process.env.CHROME ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(
    one => fs.existsSync(one),
  )
const langs = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['en', 'zh']
const page = (name, query) => {
  const url = pathToFileURL(path.join(__dirname, 'shots', name))
  url.search = new URLSearchParams(query).toString()
  return url.href
}

;(async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--hide-scrollbars', '--force-color-profile=srgb', '--allow-file-access-from-files'] })
  const tab = await browser.newPage()
  for (const lang of langs) {
    const out = path.join(__dirname, 'assets', lang)
    fs.mkdirSync(out, { recursive: true })
    const shots = [
      ['screenshot.png', page('checkout.html', { lang, status: '1' }), 375, 720],
      ['design.png', page('design.html', { lang }), 560, 820],
      ['after-375.png', page('checkout.html', { lang, fixed: '1' }), 375, 720],
      ['after-768.png', page('checkout.html', { lang, fixed: '1' }), 768, 520],
    ]
    for (const [name, url, width, height] of shots) {
      await tab.setViewport({ width, height, deviceScaleFactor: 2 })
      await tab.goto(url, { waitUntil: 'networkidle0' })
      await tab.evaluate(() => document.fonts.ready)
      await tab.screenshot({ path: path.join(out, name) })
      console.log(`${lang}/${name}`)
    }
  }
  await browser.close()
})().catch(error => {
  console.error(error)
  process.exit(1)
})
