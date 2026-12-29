import type { On, SessionInfo } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { FoundElement, MockClock } from 'claude-code/testing'

import { fileName, imageMentions, resolveMention, shortened, textWidth } from '../hooks/mentions'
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
    // A paste has no file to name: its caption names its tag.
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('[Image \\#1 ↗](#term-images-open-1370685c-2c3d-4377-b304-000000000000%230)')
    await ui.unmount()
  })

  test('pictures in one drawing are shrunk to share its Image budget', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    // Two pictures of 1.4M characters each: over 2 MiB together once decoded; sips shrinks them.
    const big = { type: 'image', file: { base64: PNG_1 + 'A'.repeat(1_400_000), type: 'image/png' } }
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

  test('pictures within 2 MiB together once decoded are drawn as they are', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    let runs = 0
    on('process.run', () => {
      runs += 1
      return { value: { exitCode: 0, stdout: PNG_1, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    // 2.4M characters of base64 are 1.8 MB of pictures.
    const base64 = PNG_1.replace(/=+$/, '') + 'A'.repeat(1_200_000 - PNG_1.replace(/=+$/, '').length)
    const call = { tool: 'Read', input: {}, isRunning: false, isErrored: false, isInterrupted: false, output: { type: 'image', file: { base64, type: 'image/png' } } }
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolGroup',
      props: { calls: [{ ...call, tool_use_id: 'c' }, { ...call, tool_use_id: 'd' }], isActive: false, isExpanded: false },
      viewport: VIEWPORT,
    })
    await settle(clock)
    for (const key of ['c#0', 'd#0']) {
      expect(((await ui.find({ type: 'Image', key }))?.props.source as { png: string } | undefined)?.png.length).toBe(1_200_000)
    }
    expect(runs).toBe(0)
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

  test('a conversion past what a process answers is made again smaller', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const sides: (string | undefined)[] = []
    // As a detailed JPEG does: over 4 MiB of base64 at its own size, and still at 1600.
    on('process.run', ($, e) => {
      const side = e.argv[5]
      sides.push(side)
      const isStdoutTruncated = side === '0' || side === '1600'
      return { value: { exitCode: 0, stdout: PNG_1, stderr: '', isStdoutTruncated, isStderrTruncated: false } }
    })
    const jpeg = { type: 'image', file: { base64: toBase64(jpegHead(1980, 1032)), type: 'image/jpeg' } }
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolResult',
      props: { tool_use_id: 'toolu_10', tool: 'Read', output: jpeg, isErrored: false },
      viewport: VIEWPORT,
    })
    await settle(clock)
    expect((await ui.find({ type: 'Image', key: 'toolu_10#0' }))?.props.source).toEqual({ png: PNG_1 })
    expect(sides).toEqual(['0', '1600', '1024'])
    await ui.unmount()
  })

  test('a picture too large at every size says so, not "exit 0"', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    on('process.run', () => ({ value: { exitCode: 0, stdout: PNG_1, stderr: '', isStdoutTruncated: true, isStderrTruncated: false } }))
    const jpeg = { type: 'image', file: { base64: toBase64(jpegHead(1980, 1032)), type: 'image/jpeg' } }
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolResult',
      props: { tool_use_id: 'toolu_11', tool: 'Read', output: jpeg, isErrored: false },
      viewport: VIEWPORT,
    })
    await settle(clock)
    expect(await ui.find({ type: 'Text', text: /could not be drawn: still over 2 MiB at 640 pixels/ })).toBeDefined()
    await ui.unmount()
  })

  // auto's first guess, by the terminal's environment; the probe corrects it.
  const TERMINALS: [string, Record<string, string>, boolean][] = [
    ['Ghostty (and herdr desktop, built on it)', { TERM_PROGRAM: 'ghostty' }, true],
    ['kitty', { TERM: 'xterm-kitty', KITTY_WINDOW_ID: '1' }, true],
    ['iTerm2', { TERM_PROGRAM: 'iTerm.app', LC_TERMINAL: 'iTerm2' }, true],
    ['tmux', { TERM_PROGRAM: 'tmux', TMUX: '/tmp/tmux-501/default,1,0' }, true],
    ['WezTerm with CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1', { TERM_PROGRAM: 'WezTerm', CLAUDE_CODE_FORCE_TERMINAL_IMAGES: '1' }, true],
    ['WezTerm', { TERM_PROGRAM: 'WezTerm' }, false],
    ['GNU screen, even in Ghostty', { TERM_PROGRAM: 'ghostty', STY: '4242.pts-0.host' }, false],
  ]
  for (const [name, env, isPicture] of TERMINALS) {
    test(`auto in ${name}: ${isPicture ? 'pictures' : 'colour cells'}`, async ($, on) => {
      engine(on)
      on('env.get', ($, e) => ({ value: env[e.name] }))
      const ui = await $.ui.mount({
        plugin: 'term-images',
        surface: 'terminal',
        component: 'ToolResult',
        requestId: 'toolu_t1',
        props: { tool_use_id: 'toolu_t1', tool: 'Read', output: READ_RESULT, isErrored: false },
        viewport: VIEWPORT,
      })
      expect((await ui.find({ type: 'Image' })) !== undefined).toBe(isPicture)
      await ui.unmount()
    })
  }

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

describe('many pictures', () => {
  const OK = { exitCode: 0, stdout: PNG_1, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
  const JPEG = { type: 'image', file: { base64: toBase64(jpegHead(200, 100)), type: 'image/jpeg' } }
  const FULLSCREEN = { ...VIEWPORT, isFullscreen: true }

  function group(requestId: string, ids: readonly string[], output: unknown = JPEG, onScreen?: { first: number; last: number; of: number } | null) {
    const call = { tool: 'Read', input: {}, isRunning: false, isErrored: false, isInterrupted: false, output }
    return {
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolGroup',
      requestId,
      props: { calls: ids.map(id => ({ ...call, tool_use_id: id })), isActive: false, isExpanded: false, ...(onScreen === undefined ? {} : { onScreen }) },
      viewport: FULLSCREEN,
    } as const
  }

  const idsOf = (name: string, count: number): string[] => Array.from({ length: count }, (_, i) => `${name}${i}`)

  test('a picture scrolled back to is not converted again, however many came after', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    let runs = 0
    on('process.run', () => {
      runs += 1
      return { value: OK }
    })
    for (let i = 0; i < 10; i += 1) {
      const ui = await $.ui.mount(group(`g${i}`, idsOf(`g${i}-`, 15)))
      await settle(clock)
      await ui.unmount()
    }
    expect(runs).toBe(150)

    const first = await $.ui.mount(group('g0', idsOf('g0-', 15)))
    await settle(clock)
    expect(await first.find({ type: 'Image', key: 'g0-0#0' })).toBeDefined()
    expect(runs).toBe(150)
    await first.unmount()
  })

  test('a converted picture draws its own row again, not the others', { options: { mode: 'image' } }, async ($, on) => {
    const drawn: string[] = []
    on('ui.render', ($, e) => {
      drawn.push(e.requestId)
      return $.ui.resolve(e).Text({ children: 'the engine row' })
    })
    const clock = mock.clock(on)
    on('process.run', () => ({ value: OK }))
    const still = await $.ui.mount(group('still', ['s0'], READ_RESULT))
    await settle(clock)
    drawn.length = 0

    const converting = await $.ui.mount(group('converting', idsOf('c', 3)))
    await settle(clock)
    expect(await converting.find({ type: 'Image', key: 'c2#0' })).toBeDefined()
    expect(drawn).toContain('converting')
    expect(drawn).not.toContain('still')
    await still.unmount()
    await converting.unmount()
  })

  test('few conversions run at once, and those of rows on screen go first', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const running: { stdin: string | undefined; end: () => void }[] = []
    on('process.run', async ($, e) => {
      await new Promise<void>(end => running.push({ stdin: e.init?.stdin, end }))
      return { value: OK }
    })
    const seen = { type: 'image', file: { base64: toBase64(jpegHead(300, 100)), type: 'image/jpeg' } }
    const above = await $.ui.mount(group('above', idsOf('a', 6), JPEG, null))
    const shown = await $.ui.mount(group('shown', idsOf('b', 6), seen, { first: 0, last: 9, of: 10 }))
    await clock.advance(0)
    // Two for the row off screen, asked for first, and two more for the one on screen alone.
    const inputs = () => running.map(one => (one.stdin === seen.file.base64 ? 'seen' : 'unseen'))
    expect(running.length).toBe(4)
    expect(inputs().filter(one => one === 'seen').length).toBeGreaterThanOrEqual(2)

    running[0]?.end()
    running[1]?.end()
    await settle(clock)
    expect(running.length).toBe(6)
    expect(inputs().slice(4)).toEqual(['seen', 'seen'])

    for (let i = 0; i < 12; i += 1) {
      running[i]?.end()
      await settle(clock)
    }
    expect(await above.find({ type: 'Image', key: 'a5#0' })).toBeDefined()
    expect(await shown.find({ type: 'Image', key: 'b5#0' })).toBeDefined()
    await above.unmount()
    await shown.unmount()
  })

  test('a group growing call by call does not have its pictures made again for each', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    let runs = 0
    on('process.run', () => {
      runs += 1
      return { value: OK }
    })
    // Larger than its box needs, so each is shrunk once.
    const wide = { type: 'image', file: { base64: toBase64(pngHead(2000, 500)), type: 'image/png' } }
    for (let count = 1; count <= 9; count += 1) {
      const ui = await $.ui.mount(group('growing', idsOf('w', count), wide))
      await settle(clock)
      expect(await ui.find({ type: 'Image', key: `w${count - 1}#0` })).toBeDefined()
      await ui.unmount()
    }
    expect(runs).toBe(9)
  })

  test('a result that comes without its image\'s bytes is drawn from the transcript', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const row = JSON.stringify({ uuid: 'u1', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_gone', content: [] }] }, toolUseResult: READ_RESULT })
    const asked: string[][] = []
    on('session.id', () => ({ value: 'sess-1' }))
    on('process.run', ($, e) => {
      asked.push(e.argv.slice(4))
      return { value: { ...OK, stdout: `${row}\n` } }
    })
    const ui = await $.ui.mount(group('gone', ['toolu_gone'], { type: 'image', file: { base64: '', type: 'image/png' } }))
    await settle(clock)
    expect((await ui.find({ type: 'Image', key: 'toolu_gone#0' }))?.props.source).toEqual({ png: PNG_1 })
    expect(asked).toEqual([['toolu_gone', 'sess-1', 'tool_use_id']])
    await ui.unmount()
  })

  test('one the transcript does not have either says so, and is not tried again', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    let runs = 0
    on('session.id', () => ({ value: 'sess-1' }))
    on('process.run', () => {
      runs += 1
      return { value: { ...OK, exitCode: 1, stdout: '', stderr: 'magick: no decode delegate' } }
    })
    const ui = await $.ui.mount(group('lost', ['toolu_lost'], { type: 'image', file: { base64: 'AAAA', type: 'image/png' } }))
    await settle(clock)
    expect(await ui.find({ type: 'Text', text: /could not be drawn: its data is no image/ })).toBeDefined()
    const before = runs
    await clock.advance(20_000)
    await settle(clock)
    expect(runs).toBe(before)
    await ui.unmount()
  })
})

describe('expand and open', () => {
  // A 600 x 300 PNG, as far as its header says: within what an 8-row box
  // needs, so drawn as it is, no conversion.
  const WIDE = { type: 'image', file: { base64: toBase64(pngHead(600, 300)), type: 'image/png' } }
  const OK = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

  function readResult(id: string, isExpanded = false) {
    return {
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolResult',
      props: { tool_use_id: id, tool: 'Read', output: WIDE, isErrored: false, isExpanded },
      viewport: VIEWPORT,
    } as const
  }

  function toolUse(id: string) {
    return {
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolUse',
      props: { tool_use_id: id, tool: 'Read', input: { file_path: 'C:\\pics\\wide.png' }, isRunning: false, isErrored: false, isInterrupted: false, isExpanded: true, output: WIDE },
      viewport: VIEWPORT,
    } as const
  }

  test('a group unfolded in place draws its rows\' pictures: their results are inline, with no ToolResult', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const ui = await $.ui.mount(toolUse('toolu_u1'))
    expect(await ui.find({ type: 'Image', key: 'toolu_u1#0' })).toBeDefined()
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('[wide.png ↗](file:///C:/pics/wide.png) [↕](#term-images-expand-toolu_u1%230)')
    await ui.unmount()
  })

  test('a standalone row leaves its pictures to its ToolResult, not drawing them twice', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const result = await $.ui.mount(readResult('toolu_u2', true))
    expect(await result.find({ type: 'Image' })).toBeDefined()
    await result.unmount()

    const row = await $.ui.mount(toolUse('toolu_u2'))
    expect(await row.find({ type: 'Image' })).toBeUndefined()
    await row.unmount()
  })

  test('the expand link draws a picture at the terminal\'s width, and collapse takes it back', { options: { mode: 'image', icons: 'none' } }, async ($, on) => {
    engine(on)
    const ui = await $.ui.mount(readResult('toolu_e1'))
    const columns = async () => (await ui.find({ type: 'Image', key: 'toolu_e1#0' }))?.props.columns as number
    const small = await columns()
    expect((await ui.find({ type: 'Markdown', key: 'caption:toolu_e1#0' }))?.props.text).toMatch(/ · \[expand\]/)

    await ui.press({ key: 'caption:toolu_e1#0', link: { href: '#term-images-expand-toolu_e1%230' } })
    const large = await columns()
    expect(large).toBeGreaterThan(small)
    expect((await ui.find({ type: 'Markdown', key: 'caption:toolu_e1#0' }))?.props.text).toMatch(/ · \[collapse\]/)

    await ui.press({ key: 'caption:toolu_e1#0', link: { href: '#term-images-expand-toolu_e1%230' } })
    expect(await columns()).toBe(small)
    await ui.unmount()
  })

  test('icons nerd-font draws Material Design icons from a Nerd Font', { options: { mode: 'image', icons: 'nerd-font' } }, async ($, on) => {
    engine(on)
    const ui = await $.ui.mount(readResult('toolu_i1'))
    const glyph = (code: number) => String.fromCodePoint(code)
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe(
      `[${glyph(0xf03cc)}](#term-images-open-toolu_i1%230) [${glyph(0xf0616)}](#term-images-expand-toolu_i1%230)`,
    )
    await ui.unmount()
  })

  test('icons none leaves the words alone', { options: { mode: 'image', icons: 'none' } }, async ($, on) => {
    engine(on)
    const ui = await $.ui.mount(readResult('toolu_i2'))
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('[open](#term-images-open-toolu_i2%230) · [expand](#term-images-expand-toolu_i2%230)')
    await ui.unmount()
  })

  test('icons none: a file\'s name alone is its open link, with no "open" beside it', { options: { mode: 'image', icons: 'none' } }, async ($, on) => {
    engine(on)
    const ui = await $.ui.mount(toolUse('toolu_n1'))
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('[wide.png](file:///C:/pics/wide.png) · [expand](#term-images-expand-toolu_n1%230)')
    await ui.unmount()
  })

  test('a picture already at its own size offers only open: expand would draw it no larger', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const small = { type: 'image', file: { base64: toBase64(pngHead(60, 40)), type: 'image/png' } }
    const ui = await $.ui.mount({ ...readResult('toolu_s1'), props: { ...readResult('toolu_s1').props, output: small } })
    expect((await ui.find({ type: 'Markdown', key: 'caption:toolu_s1#0' }))?.props.text).toBe('[↗](#term-images-open-toolu_s1%230)')
    await ui.unmount()
  })

  test('in the ctrl+o transcript a picture is drawn large, with no expand link', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const folded = await $.ui.mount(readResult('toolu_e2'))
    const small = (await folded.find({ type: 'Image' }))?.props.columns as number
    await folded.unmount()

    const full = await $.ui.mount(readResult('toolu_e3', true))
    expect((await full.find({ type: 'Image' }))?.props.columns as number).toBeGreaterThan(small)
    expect((await full.find({ type: 'Markdown' }))?.props.text).toBe('[↗](#term-images-open-toolu_e3%230)')
    await full.unmount()
  })

  test('open opens a Read\'s own file in the default viewer', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const runs: string[][] = []
    on('session.info', () => ({ value: { platform: 'windows' } as SessionInfo }))
    on('process.run', ($, e) => {
      runs.push([...e.argv])
      return { value: { ...OK, exitCode: 1 } } // explorer.exe's answer when it opened the file
    })
    const call = { tool_use_id: 'toolu_e4', tool: 'Read', input: { file_path: 'C:\\pics\\a cat.png' }, isRunning: false, isErrored: false, isInterrupted: false, output: WIDE }
    const ui = await $.ui.mount({
      plugin: 'term-images',
      surface: 'terminal',
      component: 'ToolGroup',
      props: { calls: [call], isActive: false, isExpanded: false },
      viewport: VIEWPORT,
    })
    const href = 'file:///C:/pics/a%20cat.png'
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toContain(`[a cat.png ↗](${href})`)

    await ui.press({ key: 'caption:toolu_e4#0', link: { href } })
    expect(runs).toEqual([['explorer.exe', 'C:\\pics\\a cat.png']])
    await ui.unmount()
  })

  test('outside fullscreen, which reports no clicks, a caption keeps only a file\'s open link', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const mainScreen = { columns: 100, rows: 40, isFullscreen: false }
    const bytesOnly = await $.ui.mount({ ...readResult('toolu_m1'), viewport: mainScreen })
    expect(await bytesOnly.find({ type: 'Image' })).toBeDefined()
    expect(await bytesOnly.find({ type: 'Markdown' })).toBeUndefined()
    await bytesOnly.unmount()

    const fromFile = await $.ui.mount({ ...toolUse('toolu_m2'), viewport: mainScreen })
    expect((await fromFile.find({ type: 'Markdown' }))?.props.text).toBe('[wide.png ↗](file:///C:/pics/wide.png)')
    await fromFile.unmount()
  })

  test('open saves a picture with no file of its own, then opens the copy', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const runs: { argv: string[]; stdin?: string }[] = []
    on('session.info', () => ({ value: { platform: 'macos' } as SessionInfo }))
    on('env.get', ($, e) => ({ value: e.name === 'TMPDIR' ? '/var/tmp/' : undefined }))
    on('process.run', ($, e) => {
      runs.push({ argv: [...e.argv], stdin: e.init?.stdin })
      return { value: OK }
    })
    const ui = await $.ui.mount(readResult('toolu_e5'))
    await ui.press({ key: 'caption:toolu_e5#0', link: { href: '#term-images-open-toolu_e5%230' } })

    const copy = '/var/tmp/term-images/toolu_e5_0.png'
    expect(runs[0]?.argv.slice(-2)).toEqual(['term-images', copy])
    expect(runs[0]?.stdin).toBe(WIDE.file.base64)
    expect(runs[1]?.argv).toEqual(['open', copy])
    await ui.unmount()
  })
})

describe('image files named in replies', () => {
  const posix = (path: string): string => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  const WIDE = pngHead(600, 300)
  /** A file last changed then is not being written now. */
  const LONG_AGO = -1_000_000

  /** The session runs in /work; these files are on disk. Answers how to write one, changed at a given time, or delete it. */
  function disk(on: On, initial: Record<string, Uint8Array>, reads: string[] = []): (path: string, bytes: Uint8Array | undefined, mtimeMs?: number) => void {
    const files: Record<string, Uint8Array | undefined> = { ...initial }
    const times: Record<string, number> = {}
    on('session.cwd', () => ({ value: '/work' }))
    on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
    const fileAt = (path: string): Uint8Array | undefined => files[posix(path)]
    on('fs.stat', ($, e) => {
      const bytes = fileAt(e.path)
      return bytes === undefined
        ? { deny: 'ENOENT' }
        : { value: { kind: 'file', size: bytes.length, mtimeMs: times[posix(e.path)] ?? LONG_AGO, isLink: false } }
    })
    on('fs.read', ($, e) => {
      reads.push(posix(e.path))
      const bytes = fileAt(e.path)
      return bytes === undefined ? { deny: 'ENOENT' } : { value: { base64: toBase64(bytes) } }
    })

    return (path, bytes, mtimeMs = LONG_AGO + 1) => {
      files[path] = bytes
      times[path] = mtimeMs
    }
  }

  /** Starts the session, whose timers look for the named files again. */
  async function start($: Parameters<NonNullable<Parameters<typeof test>[2]>>[0], on: On): Promise<void> {
    on('command.register', () => ({ value: { command: 'term-images' } }))
    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  }

  function reply(text: string, extra: { isSummary?: true } = {}, requestId = 'reply-1') {
    return {
      plugin: 'term-images',
      surface: 'terminal',
      component: 'AssistantMessage',
      requestId,
      props: { text, isFirstOfReply: true, ...extra },
      viewport: VIEWPORT,
    } as const
  }

  test('paths are found bare, in code spans and links, once each, and URLs are not', async () => {
    const text = [
      '对比图（绿色只有 UE、白色两边都有）：',
      '- .scratch/warudo/out/_fp_kuroneko.png',
      '- `.scratch/warudo/out/_pec_fringe_geom.png`（刘海几何的 50/50 混合）',
      'See `shots/a cat.JPG`, [this](docs/b.webp) and C:\\pics\\c.gif.',
      'Again .scratch/warudo/out/_fp_kuroneko.png; not https://example.com/d.png, notes.txt or e.pngx.',
      'file:///C:/My%20Pics/f.png',
    ].join('\n')
    expect(imageMentions(text)).toEqual([
      { path: '.scratch/warudo/out/_fp_kuroneko.png', format: 'png' },
      { path: '.scratch/warudo/out/_pec_fringe_geom.png', format: 'png' },
      { path: 'shots/a cat.JPG', format: 'jpg' },
      { path: 'docs/b.webp', format: 'webp' },
      { path: 'C:\\pics\\c.gif', format: 'gif' },
      { path: 'C:/My Pics/f.png', format: 'png' },
    ])
  })

  test('a path is resolved from the session\'s folder, the home folder or a Git Bash drive', async () => {
    const unix = { cwd: '/work/', home: '/home/me', isWindows: false }
    expect(resolveMention('out/a.png', unix)).toBe('/work/out/a.png')
    expect(resolveMention('./a.png', unix)).toBe('/work/a.png')
    expect(resolveMention('~/a.png', unix)).toBe('/home/me/a.png')
    expect(resolveMention('/c/a.png', unix)).toBe('/c/a.png')
    const windows = { cwd: 'C:\\work', home: 'C:\\Users\\me', isWindows: true }
    expect(resolveMention('/c/pics/a.png', windows)).toBe('C:/pics/a.png')
    expect(resolveMention('D:\\a.png', windows)).toBe('D:\\a.png')
    expect(resolveMention('out\\a.png', windows)).toBe('C:\\work/out\\a.png')
  })

  test('a long name is cut in the middle to the picture\'s width, keeping its extension', async () => {
    expect(fileName('C:\\pics\\a.png')).toBe('a.png')
    expect(fileName('/work/out/')).toBe('out')
    expect(shortened('cat.png', 16)).toBe('cat.png')
    expect(shortened('_pec_fringe_geom.png', 16)).toBe('_pec_fri…eom.png')
    expect(textWidth(shortened('_pec_fringe_geom.png', 16))).toBe(16)
    // Wide characters take two columns each.
    expect(textWidth('刘海.png')).toBe(8)
    expect(textWidth(shortened('刘海几何的混合对比图.png', 12))).toBeLessThanOrEqual(12)
    expect(shortened('averyveryverylongname', 8)).toBe('avery…me')
  })

  test('a caption names the file, its markdown escaped, cut to the picture\'s width', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    // 160 x 100: 16 columns, drawn at its own size, so no expand icon. The
    // icon leaves the name 13 columns; it takes 16, the least a name has.
    disk(on, { '/work/_fp_kuroneko_comparison.png': pngHead(160, 100) })
    const ui = await $.ui.mount(reply('`_fp_kuroneko_comparison.png`'))
    await settle(clock)
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('[\\_fp\\_kuro…son.png ↗](file:///work/_fp_kuroneko_comparison.png)')
    await ui.unmount()
  })

  test('a file the reply names is drawn under it, with an open link to the file', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    disk(on, { '/work/out/cat.png': WIDE })
    const ui = await $.ui.mount(reply('Done: `out/cat.png`, and out/missing.png is not written yet.'))
    await settle(clock)
    expect(await ui.find({ type: 'Image', key: 'reply-1@/work/out/cat.png' })).toBeDefined()
    expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('[cat.png ↗](file:///work/out/cat.png) [↕](#term-images-expand-reply-1%40%2Fwork%2Fout%2Fcat.png)')
    await ui.unmount()
  })

  test('a file over what $.fs.read takes is shrunk from the file in the shell', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    on('session.cwd', () => ({ value: '/work' }))
    on('fs.stat', ($, e) =>
      posix(e.path) === '/work/big.png' ? { value: { kind: 'file', size: 5_000_000, mtimeMs: LONG_AGO, isLink: false } } : { deny: 'ENOENT' },
    )
    on('fs.read', () => ({ deny: 'over 4 MiB' }))
    on('env.get', () => ({ value: undefined }))
    const runs: string[][] = []
    on('process.run', ($, e) => {
      runs.push([...e.argv])
      return { value: { exitCode: 0, stdout: PNG_1, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    const ui = await $.ui.mount(reply('see big.png'))
    await settle(clock)
    expect(await ui.find({ type: 'Image', key: 'reply-1@/work/big.png' })).toBeDefined()
    expect(runs.map(argv => argv.slice(-2))).toEqual([['/work/big.png', '800']])
    await ui.unmount()
  })

  test('a file written again shows in later replies; the earlier one keeps its picture', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    // The same size in bytes: only the time tells them apart.
    const write = disk(on, { '/work/cat.png': pngHead(200, 100) })
    await start($, on)
    const first = await $.ui.mount(reply('cat.png'))
    await settle(clock)
    write('/work/cat.png', pngHead(100, 200))
    await clock.advance(3_000)
    const second = await $.ui.mount(reply('cat.png', {}, 'reply-2'))
    await settle(clock)
    expect((await first.find({ type: 'Image' }))?.props.source).toEqual({ png: toBase64(pngHead(200, 100)) })
    expect((await second.find({ type: 'Image' }))?.props.source).toEqual({ png: toBase64(pngHead(100, 200)) })
    await first.unmount()
    await second.unmount()
  })

  test('a file written again is converted again, not drawn from the old conversion', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const before = jpegHead(200, 100)
    const write = disk(on, { '/work/cat.jpg': before })
    on('process.run', ($, e) => ({
      value: {
        exitCode: 0,
        stdout: toBase64(e.init?.stdin === toBase64(before) ? pngHead(200, 100) : pngHead(100, 200)),
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }))
    await start($, on)
    const first = await $.ui.mount(reply('cat.jpg'))
    await settle(clock)
    write('/work/cat.jpg', jpegHead(100, 200))
    const second = await $.ui.mount(reply('cat.jpg', {}, 'reply-2'))
    await settle(clock)
    expect((await first.find({ type: 'Image' }))?.props.source).toEqual({ png: toBase64(pngHead(200, 100)) })
    expect((await second.find({ type: 'Image' }))?.props.source).toEqual({ png: toBase64(pngHead(100, 200)) })
    await first.unmount()
    await second.unmount()
  })

  test('a reply keeps its picture drawn again under a derived id, after many other files', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const reads: string[] = []
    const names = Array.from({ length: 140 }, (_, i) => `p${i}.png`)
    const write = disk(on, { '/work/cat.png': pngHead(200, 100), ...Object.fromEntries(names.map(name => [`/work/${name}`, WIDE])) }, reads)
    const live = await $.ui.mount(reply('cat.png', {}, '1e1309e3-cd97-4d7f-88f7-36253fcd8814'))
    await settle(clock)
    await live.unmount()
    write('/work/cat.png', pngHead(100, 200))
    // Taken down before its files are read: each one read would draw it all again.
    const many = await $.ui.mount(reply(names.join(' '), {}, 'reply-2'))
    await many.unmount()
    await settle(clock)
    expect(reads).toHaveLength(1 + names.length)

    const again = await $.ui.mount(reply('cat.png', {}, '1e1309e3-cd97-4d7f-88f7-000000000000'))
    await settle(clock)
    expect((await again.find({ type: 'Image' }))?.props.source).toEqual({ png: toBase64(pngHead(200, 100)) })
    await again.unmount()
  })

  const REFRESH = '#term-images-refresh-reply-1%40%2Fwork%2Fcat.png'
  for (const [icons, mark] of [['unicode', ` [↻](${REFRESH})`], ['nerd-font', ` [${String.fromCodePoint(0xf0450)}](${REFRESH})`], ['none', ` · [refresh](${REFRESH})`]] as const) {
    test(`icons ${icons}: a picture whose file has changed since has a refresh link, the new one none`, { options: { mode: 'image', icons } }, async ($, on) => {
      engine(on)
      const clock = mock.clock(on)
      const write = disk(on, { '/work/cat.png': pngHead(200, 100) })
      await start($, on)
      const first = await $.ui.mount(reply('cat.png'))
      await settle(clock)
      const before = String((await first.find({ type: 'Markdown' }))?.props.text)
      // Written again with the same bytes: still this picture.
      write('/work/cat.png', pngHead(200, 100), LONG_AGO + 1)
      await clock.advance(1_000)
      await settle(clock)
      expect((await first.find({ type: 'Markdown' }))?.props.text).toBe(before)

      write('/work/cat.png', pngHead(100, 200), LONG_AGO + 2)
      const second = await $.ui.mount(reply('cat.png', {}, 'reply-2'))
      await clock.advance(1_000)
      await settle(clock)
      expect((await first.find({ type: 'Markdown' }))?.props.text).toBe(`${before}${mark}`)
      expect((await second.find({ type: 'Markdown' }))?.props.text).not.toContain('refresh')
      await first.unmount()
      await second.unmount()
    })
  }

  test('refresh draws the file as it is now in that reply alone, and the link goes until it changes again', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const [v1, v2, v3] = [pngHead(200, 100), pngHead(100, 200), pngHead(200, 200)]
    const logs: string[] = []
    on('ui.log', ($, e) => {
      logs.push(JSON.stringify(e))
      return { value: undefined }
    })
    const write = disk(on, { '/work/cat.png': v1 })
    await start($, on)
    const first = await $.ui.mount(reply('cat.png'))
    const other = await $.ui.mount(reply('cat.png', {}, 'reply-2'))
    const source = async (ui: typeof first) => (await ui.find({ type: 'Image' }))?.props.source
    const caption = async () => String((await first.find({ type: 'Markdown' }))?.props.text)
    const pass = async () => {
      await clock.advance(1_000)
      await settle(clock)
    }
    await settle(clock)
    write('/work/cat.png', v2, LONG_AGO + 1)
    await pass()

    await first.press({ key: 'caption:reply-1@/work/cat.png', link: { href: REFRESH } })
    await settle(clock)
    expect(await source(first)).toEqual({ png: toBase64(v2) })
    expect(await source(other)).toEqual({ png: toBase64(v1) })
    expect(await caption()).not.toContain('↻')

    write('/work/cat.png', v3, LONG_AGO + 2)
    await pass()
    await pass()
    expect(await source(first)).toEqual({ png: toBase64(v2) })
    expect(await caption()).toContain('↻')

    // Gone by the time it is pressed: the picture stays.
    write('/work/cat.png', undefined)
    await first.press({ key: 'caption:reply-1@/work/cat.png', link: { href: REFRESH } })
    await settle(clock)
    expect(await source(first)).toEqual({ png: toBase64(v2) })
    expect(logs.join(' ')).toContain('could not refresh the picture')
    await first.unmount()
    await other.unmount()
  })

  test('outside fullscreen, which reports no clicks, a changed file is marked with no link', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const write = disk(on, { '/work/cat.png': pngHead(200, 100) })
    await start($, on)
    const ui = await $.ui.mount({ ...reply('cat.png'), viewport: { ...VIEWPORT, isFullscreen: false } })
    await settle(clock)
    write('/work/cat.png', pngHead(100, 200))
    await clock.advance(1_000)
    await settle(clock)
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('[cat.png ↗](file:///work/cat.png) ≠')
    await ui.unmount()
  })

  test('a file still being written is followed until it is whole, then kept', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const write = disk(on, {})
    await start($, on)
    const now = clock.now()
    write('/work/cat.png', pngHead(200, 100), now)
    const ui = await $.ui.mount(reply('cat.png'))
    await settle(clock)
    write('/work/cat.png', pngHead(100, 200), now + 500)
    await clock.advance(1_000)
    await settle(clock)
    expect((await ui.find({ type: 'Image' }))?.props.source).toEqual({ png: toBase64(pngHead(100, 200)) })

    await clock.advance(2_000)
    write('/work/cat.png', pngHead(300, 300), now + 3_000)
    await clock.advance(2_000)
    await settle(clock)
    expect((await ui.find({ type: 'Image' }))?.props.source).toEqual({ png: toBase64(pngHead(100, 200)) })
    await ui.unmount()
  })

  test('a file written long after the reply is drawn, and stays once deleted', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const write = disk(on, {})
    await start($, on)
    const ui = await $.ui.mount(reply('cat.png'))
    await settle(clock)
    await clock.advance(60_000)
    expect(await ui.find({ type: 'Image' })).toBeUndefined()

    write('/work/cat.png', pngHead(200, 100))
    await clock.advance(1_000)
    await settle(clock)
    expect(await ui.find({ type: 'Image' })).toBeDefined()

    write('/work/cat.png', undefined)
    await clock.advance(1_000)
    await settle(clock)
    expect(await ui.find({ type: 'Image' })).toBeDefined()
    await ui.unmount()
  })

  test('past six files, the rest are counted', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    const names = Array.from({ length: 8 }, (_, i) => `p${i}.png`)
    disk(on, Object.fromEntries(names.map(name => [`/work/${name}`, WIDE])))
    const ui = await $.ui.mount(reply(names.join(' ')))
    await settle(clock)
    expect(await ui.findAll({ type: 'Image' })).toHaveLength(6)
    expect(await ui.find({ type: 'Text', text: '+2 more' })).toBeDefined()
    await ui.unmount()
  })

  test('assistantImages false draws none', { options: { mode: 'image', assistantImages: false } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    disk(on, { '/work/cat.png': WIDE })
    const ui = await $.ui.mount(reply('cat.png'))
    await settle(clock)
    expect(await ui.find({ type: 'Image' })).toBeUndefined()
    await ui.unmount()
  })

  test('a summary of the text draws none: the text it stands for does', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    disk(on, { '/work/cat.png': WIDE })
    const ui = await $.ui.mount(reply('cat.png', { isSummary: true }))
    await settle(clock)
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

  test('in tmux and iTerm2, which draw no file source, a pasted PNG is sent as bytes', { options: { mode: 'image' } }, async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    on('prompt.read', () => ({ value: { text: '[Image #1]', cursor: 10 } }))
    // Small enough to draw as it is: no conversion.
    cache(on, { [`${DIR}/1.png`]: pngHead(200, 100) }, { ...UNIX, env: { ...UNIX.env, TMUX: '/tmp/tmux-501/default,1,0' } })

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)
    const band = await $.ui.mount({ plugin: 'term-images', surface: 'terminal', component: 'AbovePrompt', props: BAND, viewport: VIEWPORT })
    await settle(clock)
    const source = (await band.find({ type: 'Image' }))?.props.source as Record<string, unknown> | undefined
    expect(source?.png).toBe(toBase64(pngHead(200, 100)))
    expect(source?.file).toBeUndefined()
    await band.unmount()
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
