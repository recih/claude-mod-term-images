import type { On, SessionInfo } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { FoundElement, MockClock } from 'claude-code/testing'

import { fit, fitTiles, fromBase64, imageNumbers, imageSize, parseBmp, tileBox, toBase64, toCells } from '../hooks/pixels'

// A 1x1 PNG, and a 2x2 one.
const PNG_1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
const READ_RESULT = {
  type: 'image',
  file: { base64: PNG_1, type: 'image/png', originalSize: 70 },
}
const VIEWPORT = { columns: 100, rows: 40 }
const BAND = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 20,
  bodyColumns: 100,
  scroll: { bodyRows: 19, offset: 0 },
  view: {},
}

/** The first bytes of a PNG of that size: its signature and IHDR. */
function pngHead(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

/** The first bytes of a JPEG of that size: SOI, an APP0 segment to skip, then SOF0. */
function jpegHead(width: number, height: number): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array<number>(14).fill(0)]
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, ...new Array<number>(9).fill(0)]
  return Uint8Array.from([0xff, 0xd8, ...app0, ...sof0])
}

/** Lets background conversions run: each starts on a timer and draws the rows again when done. */
async function settle(clock: MockClock): Promise<void> {
  for (let step = 0; step < 3; step += 1) {
    await clock.advance(0)
  }
}

// What the engine draws beneath the plugin: its own row.
function engine(on: On): void {
  on('ui.render', ($, e) => $.ui.resolve(e).Text({ children: 'the engine row' }))
}

describe('drawing', () => {
  test('a Read image result draws an Image under the row', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolResult',
      requestId: 'toolu_1',
      props: { tool_use_id: 'toolu_1', tool: 'Read', output: READ_RESULT, isErrored: false },
      viewport: VIEWPORT,
    })
    const image = await ui.find({ type: 'Image' })
    expect(image).toBeDefined()
    expect(image?.props.columns).toBe(1)
    expect(image?.props.rows).toBe(1)
    await ui.unmount()
  })

  test('several pictures sit side by side, wrapping, not one per line', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const call = { tool_use_id: 'toolu_7', tool: 'Read', input: {}, isRunning: false, isErrored: false, isInterrupted: false, output: READ_RESULT }
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolGroup',
      props: { calls: [call, { ...call, tool_use_id: 'toolu_8' }], isActive: false, isExpanded: false },
      viewport: VIEWPORT,
    })
    const outer = await ui.find({ type: 'Box' })
    const row = outer?.children.find(
      (child): child is FoundElement =>
        typeof child === 'object' && child !== null && (child as FoundElement).type === 'Box' && 'flexWrap' in (child as FoundElement).props,
    )
    expect(row?.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' })
    await ui.unmount()
  })

  test('a folded Read group draws its pictures under the count line', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const call = { tool_use_id: 'toolu_2', tool: 'Read', input: {}, isRunning: false, isErrored: false, isInterrupted: false, output: READ_RESULT }
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolGroup',
      props: { calls: [call, { ...call, tool_use_id: 'toolu_3' }], isActive: false, isExpanded: false },
      viewport: VIEWPORT,
    })
    const first = await ui.find({ type: 'Image', key: 'toolu_2#0' })
    const second = await ui.find({ type: 'Image', key: 'toolu_3#0' })
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    await ui.unmount()
  })

  test('a pasted image draws under its prompt row, drawn under a derived id', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    // A test has no transcript to store the row in, so the append rejects at
    // the bottom; the plugin kept the pictures before passing the row down.
    await $.session.append({
      uuid: '1370685c-2c3d-4377-b304-b8aec526efd6',
      door: 'prompt',
      origin: { kind: 'composer' },
      message: {
        type: 'user',
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_1 } },
          { type: 'text', text: '[Image #1] what is this?' },
        ],
      },
    }).catch(() => undefined)
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'UserMessage',
      requestId: '1370685c-2c3d-4377-b304-000000000000',
      props: { text: '[Image #1] what is this?', origin: { kind: 'composer' }, isExpanded: false },
      viewport: VIEWPORT,
    })
    expect(await ui.find({ type: 'Image', key: '1370685c-2c3d-4377-b304-000000000000#0' })).toBeDefined()
    await ui.unmount()
  })

  test('pictures in one drawing are shrunk to share its Image budget', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    // Two pictures of 1.2M characters each: over 2 MiB together; sips shrinks them.
    const big = { type: 'image', file: { base64: PNG_1 + 'A'.repeat(1_200_000), type: 'image/png' } }
    on('process.run', () => ({ value: { exitCode: 0, stdout: PNG_1, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    const call = { tool: 'Read', input: {}, isRunning: false, isErrored: false, isInterrupted: false }
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolGroup',
      props: { calls: [{ ...call, tool_use_id: 'a', output: big }, { ...call, tool_use_id: 'b', output: big }], isActive: false, isExpanded: false },
      viewport: VIEWPORT,
    })
    await settle(clock)
    for (const key of ['a#0', 'b#0']) {
      const image = await ui.find({ type: 'Image', key })
      expect((image?.props.source as { png: string } | undefined)?.png).toBe(PNG_1)
    }
    await ui.unmount()
  })

  test('on Windows a JPEG is converted in Git Bash, not /bin/sh', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const bash = 'D:\\Git\\bin\\bash.exe'
    const shells: string[] = []
    on('session.info', () => ({ value: { platform: 'windows' } as SessionInfo }))
    on('env.get', ($, e) => ({ value: e.name === 'CLAUDE_CODE_GIT_BASH_PATH' ? bash : undefined }))
    on('fs.exists', ($, e) => ({ value: e.path === bash }))
    on('process.run', ($, e) => {
      shells.push(e.argv[0] ?? '')
      return { value: { exitCode: 0, stdout: PNG_1, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    const jpeg = { type: 'image', file: { base64: toBase64(jpegHead(2, 2)), type: 'image/jpeg' } }
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolResult',
      props: { tool_use_id: 'toolu_6', tool: 'Read', output: jpeg, isErrored: false },
      viewport: VIEWPORT,
    })
    await settle(clock)
    const image = await ui.find({ type: 'Image', key: 'toolu_6#0' })
    expect((image?.props.source as { png?: string } | undefined)?.png).toBe(PNG_1)
    expect(shells).toEqual([bash])
    await ui.unmount()
  })

  test('a failed conversion says why, and is tried again a while later', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    let isBroken = true
    on('process.run', () => ({
      value: isBroken
        ? { exitCode: 1, stdout: '', stderr: 'magick: no such delegate', isStdoutTruncated: false, isStderrTruncated: false }
        : { exitCode: 0, stdout: PNG_1, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    }))
    const jpeg = { type: 'image', file: { base64: toBase64(jpegHead(2, 2)), type: 'image/jpeg' } }
    const draw = () =>
      $.ui.mount({
        plugin: 'term-images',
        surface: 'terminal',
        component: 'ToolResult',
        props: { tool_use_id: 'toolu_9', tool: 'Read', output: jpeg, isErrored: false },
        viewport: VIEWPORT,
      })

    const failed = await draw()
    await settle(clock)
    expect(await failed.find({ type: 'Text', text: /could not be drawn: .*magick: no such delegate/ })).toBeDefined()
    await failed.unmount()

    isBroken = false
    await clock.advance(5_000)
    const again = await draw()
    await settle(clock)
    expect((await again.find({ type: 'Image', key: 'toolu_9#0' }))?.props.source).toEqual({ png: PNG_1 })
    await again.unmount()
  })

  test('off leaves the engine row alone', { options: { mode: 'off' } }, async ($, on) => {
    engine(on)
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolResult',
      props: { tool_use_id: 'toolu_4', tool: 'Read', output: READ_RESULT, isErrored: false },
      viewport: VIEWPORT,
    })
    expect(await ui.find({ type: 'Image' })).toBeUndefined()
    await ui.unmount()
  })

  test('other surfaces draw their own pictures', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'desktop',
      component: 'ToolResult',
      props: { tool_use_id: 'toolu_5', tool: 'Read', output: READ_RESULT, isErrored: false },
      viewport: VIEWPORT,
    })
    expect(await ui.find({ type: 'Image' })).toBeUndefined()
    await ui.unmount()
  })
})

describe('drafts', () => {
  const DIR = '/tmp/t/claude-501/-work/sess-1/images'

  // Claude Code's image cache beneath the plugin: CLAUDE_CODE_TMPDIR is /tmp/t,
  // a stray file and another project's folder beside this session's.
  // The engine hands $.fs paths on as the platform writes them (C:\tmp\t on
  // Windows): the mocks match them without drive or backslashes.
  const posix = (path: string): string => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  const is = (path: string, want: string): boolean => posix(path).endsWith(posix(want))

  type Layout = { env: Record<string, string>; base: string; root: string; project: string }
  const UNIX: Layout = { env: { CLAUDE_CODE_TMPDIR: '/tmp/t' }, base: '/tmp/t', root: 'claude-501', project: '-work' }

  function cache(on: On, files: Record<string, Uint8Array>, layout: Layout = UNIX): void {
    const { env, base, root, project } = layout
    const dir = `${base}/${root}/${project}/sess-1/images`
    const entry = { size: 0, mtimeMs: 0, isLink: false }
    on('command.register', () => ({ value: { command: 'term-images' } }))
    on('session.start', () => ({ cwd: '/work' }))
    on('session.id', () => ({ value: 'sess-1' }))
    on('env.get', ($, e) => ({ value: env[e.name] }))
    on('fs.list', ($, e) => ({
      value: is(e.path, base)
        ? [{ name: root, kind: 'dir', ...entry }, { name: 'notes.txt', kind: 'file', ...entry }]
        : is(e.path, `${base}/${root}`)
          ? [{ name: '-other', kind: 'dir', ...entry }, { name: project, kind: 'dir', ...entry }]
          : [],
    }))
    const fileAt = (path: string): Uint8Array | undefined =>
      Object.entries(files).find(([name]) => is(path, name))?.[1]
    on('fs.exists', ($, e) => ({ value: is(e.path, dir) || fileAt(e.path) !== undefined }))
    on('fs.read', ($, e) => {
      const bytes = fileAt(e.path)
      return bytes === undefined ? { deny: 'ENOENT' } : { value: { base64: toBase64(bytes) } }
    })
  }

  test('a pasted PNG shows from Claude Code\'s cache as a file the terminal reads, and clears with its tag', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    let draft = 'see [Image #1] and [Image #2]'
    on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
    cache(on, { [`${DIR}/1.png`]: pngHead(800, 400) })

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)
    const band = await $.ui.mount({ plugin: 'term-images', surface: 'terminal', component: 'AbovePrompt', props: BAND, viewport: VIEWPORT })
    const image = await band.find({ type: 'Image', key: 'draft-1' })
    expect(image?.props).toMatchObject({ source: { file: `${DIR}/1.png`, format: 'png' } })
    expect(await band.find({ type: 'Text', text: '#1' })).toBeDefined()
    // #2 has no file (yet): a placeholder tile, not a broken picture.
    expect(await band.find({ type: 'Text', text: 'no preview' })).toBeDefined()
    await band.unmount()

    draft = ''
    await clock.advance(200)
    const after = await $.ui.mount({ plugin: 'term-images', surface: 'terminal', component: 'AbovePrompt', props: BAND, viewport: VIEWPORT })
    expect(await after.find({ type: 'Image' })).toBeUndefined()
    await after.unmount()
  })

  test('on Windows the cache is found under TEMP, in a folder named claude', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    // No CLAUDE_CODE_TMPDIR, no uid: <TEMP>\claude\<project>\<session>\images.
    const temp = 'C:/Users/a/AppData/Local/Temp'
    const dir = `${temp}/claude/219a336e386cbb9c/sess-1/images`
    on('prompt.read', () => ({ value: { text: '[Image #1]', cursor: 10 } }))
    cache(on, { [`${dir}/1.png`]: pngHead(800, 400) }, { env: { TEMP: `${temp}/` }, base: temp, root: 'claude', project: '219a336e386cbb9c' })

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)
    const band = await $.ui.mount({ plugin: 'term-images', surface: 'terminal', component: 'AbovePrompt', props: BAND, viewport: VIEWPORT })
    expect((await band.find({ type: 'Image', key: 'draft-1' }))?.props).toMatchObject({ source: { file: `${dir}/1.png` } })
    await band.unmount()
  })

  test('a sent paste whose append went unseen draws from the file it was sent from', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const text = '[Image #1] what is this?'
    on('prompt.read', () => ({ value: { text, cursor: text.length } }))
    cache(on, { [`${DIR}/1.png`]: fromBase64(PNG_1) })
    // The transcript has no such row (yet).
    on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    on('prompt.submit', ($, e) => ({ text: e.text }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'UserMessage',
      requestId: 'sent-row',
      props: { text, origin: { kind: 'composer' }, isExpanded: false },
      viewport: VIEWPORT,
    })
    const image = await ui.find({ type: 'Image', key: 'sent-row#0' })
    expect((image?.props.source as { png?: string } | undefined)?.png).toBe(PNG_1)
    await ui.unmount()
  })

  test('a pasted JPEG is converted for its tile',{ options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    on('prompt.read', () => ({ value: { text: '[Image #3]', cursor: 10 } }))
    cache(on, { [`${DIR}/3.jpg`]: jpegHead(640, 480) })
    on('process.run', () => ({ value: { exitCode: 0, stdout: PNG_1, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)
    const band = await $.ui.mount({ plugin: 'term-images', surface: 'terminal', component: 'AbovePrompt', props: BAND, viewport: VIEWPORT })
    await settle(clock)
    const image = await band.find({ type: 'Image' })
    expect((image?.props.source as { png?: string } | undefined)?.png).toBe(PNG_1)
    await band.unmount()
  })
})

describe('pixels', () => {
  test('fit keeps the aspect within the limits', async () => {
    expect(fit({ width: 1600, height: 900 }, 64, 16)).toEqual({ columns: 60, rows: 16 })
    expect(fit({ width: 900, height: 1600 }, 64, 16)).toEqual({ columns: 19, rows: 16 })
    expect(fit({ width: 40, height: 40 }, 64, 16)).toEqual({ columns: 4, rows: 2 })
  })

  test('a 24-bit bottom-up BMP becomes half-block cells', async () => {
    // 1 x 2 pixels, bottom-up: the first row stored is the bottom one (blue).
    const header = new Uint8Array(54)
    const view = new DataView(header.buffer)
    view.setUint16(0, 0x4d42, true)
    view.setUint32(10, 54, true)
    view.setUint32(14, 40, true)
    view.setInt32(18, 1, true)
    view.setInt32(22, 2, true)
    view.setUint16(28, 24, true)
    const rows = Uint8Array.of(0xff, 0, 0, 0, 0, 0, 0xff, 0) // BGR + pad: blue, then red
    const bmp = new Uint8Array(header.length + rows.length)
    bmp.set(header)
    bmp.set(rows, header.length)
    const cells = fromBase64(toCells(parseBmp(bmp), { columns: 1, rows: 1 }))
    const words = new Uint32Array(cells.buffer)
    expect(Array.from(words)).toEqual([0x2580, 0xff0000, 0x0000ff])
  })

  test('a 32-bit BMP as sips writes it keeps its colours and its transparency', async () => {
    // sips -s format bmp of a 2x2 RGBA PNG: red, green / blue, transparent.
    const bmp = fromBase64(
      'Qk2aAAAAAAAAAIoAAAB8AAAAAgAAAP7///8BACAAAwAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AAD/AAD/AAAAAAAA/0JHUnMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//wD/AP//AAD/AAAAAA==',
    )
    const cells = fromBase64(toCells(parseBmp(bmp), { columns: 2, rows: 1 }))
    expect(Array.from(new Uint32Array(cells.buffer))).toEqual([
      0x2580, 0xff0000, 0x0000ff,
      0x2580, 0x00ff00, 0x01000000,
    ])
  })

  test('a draft\'s image numbers come in order, once each', async () => {
    expect(imageNumbers('look [Image #2] and [Image #1] again [Image #2]')).toEqual([2, 1])
    expect(imageNumbers('[Image 1] [image #3] #4')).toEqual([])
  })

  test('image sizes are read from PNG, GIF, WebP and JPEG headers', async () => {
    expect(imageSize(pngHead(1630, 632))).toEqual({ width: 1630, height: 632 })
    expect(imageSize(jpegHead(941, 1672))).toEqual({ width: 941, height: 1672 })
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00])
    expect(imageSize(gif)).toEqual({ width: 320, height: 240 })
    const webp = new Uint8Array(30)
    webp.set([...'RIFF'].map(c => c.charCodeAt(0)), 0)
    webp.set([...'WEBPVP8X'].map(c => c.charCodeAt(0)), 8)
    webp.set([0x7f, 0x02, 0x00, 0xdf, 0x01, 0x00], 24) // 640 x 480, each less one
    expect(imageSize(webp)).toEqual({ width: 640, height: 480 })
    expect(imageSize(Uint8Array.from([1, 2, 3]))).toBeNull()
  })

  test('draft tiles keep their shape and shrink to fit one row', async () => {
    const square = { width: 500, height: 500 }
    expect(tileBox(square, 8)).toEqual({ columns: 17, rows: 8 })
    expect(tileBox({ width: 3000, height: 500 }, 8)).toEqual({ columns: 32, rows: 3 })
    expect(tileBox({ width: 100, height: 2000 }, 8)).toEqual({ columns: 4, rows: 8 })
    // Plenty of room: 8 rows. A short band: its border and number take 3 rows.
    expect(fitTiles([square], 20, 120)).toEqual([{ columns: 17, rows: 8 }])
    expect(fitTiles([square], 7, 120)).toEqual([{ columns: 8, rows: 4 }])
    // Three squares at 8 rows need 3 * 19 + 2 = 59 columns; 50 takes them to 6.
    expect(fitTiles([square, square, square], 20, 50)).toEqual(new Array(3).fill({ columns: 13, rows: 6 }))
  })
})
