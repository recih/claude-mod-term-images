import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, FsStat, ImageSource, Register, RenderElement, RenderViewport } from 'claude-code'

import type { TermImagesDraft, TermImagesFormat, TermImagesMode, TermImagesPicture } from '../types'
import { fileName, imageMentions, resolveMention, shortened, textWidth } from './mentions'
import type { Mention } from './mentions'
import { decodedSize, fit, fitTiles, fromBase64, imageNumbers, imageSize, isImageData, parseBmp, pngSize, toCells } from './pixels'
import type { Box, Size } from './pixels'

type Mode = 'image' | 'blocks' | 'off'
/** A picture to draw, by a stable id; `path` the file it came from, when one is known. */
/** `label` names a picture with no file in its caption: a paste's `Image #N`. */
/** `version` tells apart the contents a file has had, so each is converted anew. */
/** `refresh`, where the file has other contents by now: draws those in this picture's place. */
type Found = { id: string; picture: TermImagesPicture; path?: string; label?: string; version?: string; refresh?: () => Promise<void> }
/**
 * A file one reply names, with the picture that reply draws: undefined until
 * looked for, null where there is none. Once `isSettled` it stays, and the file
 * is looked at only to tell whether the picture `isOutdated`: `checked` is the
 * version last compared with it.
 */
type Mentioned = {
  /** The reply's row, as `rowKey` has it. */
  site: string
  path: string
  format: TermImagesFormat
  version: string | undefined
  picture: TermImagesPicture | null | undefined
  failures: number
  isSettled: boolean
  checked: string | undefined
  isOutdated: boolean
}
type Png = Size & { data: string }
/** The row a drawing is for, by its `requestId`, and whether the person sees it now. */
type Place = { site: string; isOnScreen: boolean }
/** A value `made` is asked for, until it is made: the rows to draw again with it. */
type Work = { sites: Set<string>; isOnScreen: boolean; isRunning: boolean; run: () => Promise<void> }
type Icons = 'unicode' | 'nerd-font' | 'none'
type Config = { mode: TermImagesMode; maxRows: number; maxColumns: number; icons: Icons; assistantImages: boolean }

const modeOverride = atom({ plugin: 'term-images', key: 'mode' } as const, null)
const imageless = atom({ plugin: 'term-images', key: 'imageless' } as const, null)
const promptPictures = { plugin: 'term-images', key: 'prompt' } as const
const fileless = atom({ plugin: 'term-images', key: 'fileless' } as const, null)
const drafts = atom({ plugin: 'term-images', key: 'drafts' } as const, [])
/** Counted up to draw one row again: `$.ui.invalidate` draws every row, each handed all its images anew. */
const redraws = { plugin: 'term-images', key: 'redraws' } as const
const expandedIds = atom({ plugin: 'term-images', key: 'expanded' } as const, [])

/** What an `Image` source takes as bytes. */
const MAX_PNG_BYTES = 2 * 1024 * 1024
/** What one drawing may carry in Image sources, all of them together, once decoded. */
const TREE_IMAGE_BYTES = 2 * 1024 * 1024
/** The same in base64 characters, four for three bytes, with a tenth to spare. */
const TREE_IMAGE_CHARACTERS = Math.floor((TREE_IMAGE_BYTES * 0.9 * 4) / 3)
/** About what a terminal cell spans on a Retina screen: the pixels a box needs. */
const CELL_PIXELS = { width: 20, height: 40 }
/** How long a failed conversion is shown as failed before a drawing tries it again. */
const RETRY_MS = 5_000
/** How many times a failure is tried again. */
const MAX_RETRIES = 3
/** How many drafts' files stay in memory. */
const CACHE_ENTRIES = 32
/** What the results of background work (a picture's PNG, its fitted copy, its cells) may take in memory, in characters. */
const MADE_CHARACTERS = 1024 * 1024 * 1024
/** How many results are made at once, each in a shell of its own. */
const MAX_RUNNING = 4
/** How many may be running for one no one sees yet to be started: the rest is kept for the rows on screen. */
const MAX_RUNNING_UNSEEN = 2
/** What `made` keeps for a failure that trying again would not change. */
const NEVER = 'never'
/** How many of the image files a reply names are drawn under it; the rest are counted. */
const MAX_MENTIONED = 6
/**
 * The columns a caption's file name may take however narrow its picture:
 * a caption past a narrow picture's width beats a name too cut to read.
 */
const MIN_NAME_COLUMNS = 16
/**
 * The longest side a named file over 4 MiB (more than `$.fs.read` takes) is
 * shrunk to: 800 x 800 at 8 bits with alpha is 2.4 MiB raw, so even noise
 * stays under what a process answers (4 MiB of base64), and near what an
 * Image takes (2 MiB) without another conversion.
 */
const SHRUNK_SIDE = 800
const MODES: readonly TermImagesMode[] = ['auto', 'image', 'blocks', 'off']
const ICON_SETS: readonly Icons[] = ['unicode', 'nerd-font', 'none']
/**
 * The caption links' icons. unicode: arrows most fonts have. nerd-font:
 * Material Design icons a Nerd Font has (arrow-expand, arrow-collapse,
 * open-in-new), in the supplementary private use area. none: words. A picture
 * whose file has changed since has `refresh` (refresh), or where no click is
 * reported, the mark `outdated` (history), no link.
 */
const LABELS: Record<Icons, { expand: string; collapse: string; open: string; refresh: string; outdated: string }> = {
  unicode: { expand: '↕', collapse: '↕', open: '↗', refresh: '↻', outdated: '≠' },
  'nerd-font': {
    expand: String.fromCodePoint(0xf0616),
    collapse: String.fromCodePoint(0xf0615),
    open: String.fromCodePoint(0xf03cc),
    refresh: String.fromCodePoint(0xf0450),
    outdated: String.fromCodePoint(0xf02da),
  },
  none: { expand: 'expand', collapse: 'collapse', open: 'open', refresh: 'refresh', outdated: 'outdated' },
}

// base64 on stdin -> converted picture as base64 on stdout.
// $1 png|bmp; png: $2 the longest side (0 keeps it); bmp: $2 x $3 exactly.
const CONVERT = `set -e
d=$(mktemp -d "\${TMPDIR:-/tmp}/term-images.XXXXXX"); trap 'rm -rf "$d"' EXIT
# Git Bash on Windows: a native magick.exe opens C:/... paths, not /tmp/...
if command -v cygpath >/dev/null 2>&1; then d=$(cygpath -m "$d"); fi
base64 -d > "$d/in" 2>/dev/null || base64 -D > "$d/in"
if command -v sips >/dev/null 2>&1; then
  if [ "$1" = png ]; then
    if [ "$2" -gt 0 ]; then sips -s format png -Z "$2" "$d/in" --out "$d/out" >/dev/null
    else sips -s format png "$d/in" --out "$d/out" >/dev/null; fi
  else sips -s format bmp -z "$3" "$2" "$d/in" --out "$d/out" >/dev/null; fi
elif command -v magick >/dev/null 2>&1; then
  if [ "$1" = png ]; then
    if [ "$2" -gt 0 ]; then magick "$d/in[0]" -resize "$2x$2>" "png:$d/out"
    else magick "$d/in[0]" "png:$d/out"; fi
  else magick "$d/in[0]" -resize "$2x$3!" -alpha on "BMP3:$d/out"; fi
else echo "neither sips nor ImageMagick is installed" >&2; exit 3; fi
base64 < "$d/out" | tr -d '\\n'`

/** How often the prompt box is read for `[Image #N]` tags: a paste raises no `prompt.edit`. */
const DRAFT_POLL_MS = 200
/** How often the files replies name are looked at: for one missing, still being written, or changed since. */
const MENTION_POLL_MS = 1_000
/** A file changed less than this ago may still be being written. */
const WRITING_MS = 1_000
/** What the pictures replies keep may take in memory, in base64 characters. */
const MENTIONED_CHARACTERS = 128 * 1024 * 1024
/** Polls a tag's file is looked for (it lands a moment after the tag) before its tile says so. */
const DRAFT_LOOKS = 25
const FORMATS: readonly TermImagesFormat[] = ['png', 'jpg', 'gif', 'webp']
const MEDIA_TYPES: Record<TermImagesFormat, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

// The transcript lines of session $2 whose $3 (`uuid`, `tool_use_id`) starts
// with $1: a resumed session's rows were loaded rather than appended, and a
// long one's results may come without their images' bytes.
const FIND_ROW = `c="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
if command -v cygpath >/dev/null 2>&1; then c=$(cygpath -u "$c"); fi
for f in "$c"/projects/*/"$2".jsonl; do
  [ -f "$f" ] && grep -F "\\"$3\\":\\"$1" "$f" && exit 0
done
exit 1`

let config: Config = { mode: 'auto', maxRows: 8, maxColumns: 64, icons: 'unicode', assistantImages: true }
/** What the terminal is first guessed to draw; the probe's answer corrects it. */
type Terminal = { mode: 'image' | 'blocks'; readsFiles: boolean }
let detected: Promise<Terminal> | undefined
let shell: Promise<string> | undefined
const heldPrompts = new Map<string, TermImagesPicture[]>()
/** Calls whose result has been drawn as a ToolResult of its own, by tool_use_id. */
const resultRows = new Set<string>()
/** What `made` made, by key (`png:`, `fit:`, `cells:`, `row:`), the longest unused first. */
const madeValues = new Map<string, unknown>()
/** What `madeValues` takes in memory, in characters. */
let madeCharacters = 0
/** What `made` is making or is to make, by key. */
const work = new Map<string, Work>()
/** How often a key's failure has been tried again. */
const retries = new Map<string, number>()
/** Why a picture could not be converted, by its id. */
const failures = new Map<string, string>()
/** Lines already written to the debug log, so a redraw does not repeat them. */
const traced = new Set<string>()
const probed = new Set<string>()
let isCheckingDraft = false
let isCheckingMentions = false
/**
 * The files replies name, by reply and path. Apart from `madeValues`, which
 * forgets its oldest: a reply's picture read again would be the file's newer one.
 */
const mentioned = new Map<string, Mentioned>()
/** The named files being read now, by path and version. */
const beingRead = new Map<string, Promise<TermImagesPicture | null>>()
/** Where Claude Code caches this session's pasted images, once found. */
let imagesAt: { session: string; dir: string } | undefined
/** The tags last put in `drafts`, so an unchanged draft writes nothing. */
let shownDraft: string | undefined
let lookingFor: string | undefined
let draftLooks = 0
const draftSizes = new Map<string, TermImagesDraft['size']>()
const draftBytes = new Map<string, Promise<TermImagesPicture | null>>()
/** The cached file of each `[Image #N]` sent from this process, for the session in `sentSession`. */
const sentFiles = new Map<number, { path: string; format: TermImagesFormat }>()
let sentSession: string | undefined

export const register: Register = (on, options) => {
  config = {
    mode: MODES.find(one => one === options.mode) ?? 'auto',
    maxRows: positive(options.maxRows, 8),
    maxColumns: positive(options.maxColumns, 64),
    icons: ICON_SETS.find(one => one === options.icons) ?? 'unicode',
    assistantImages: options.assistantImages !== false && options.assistantImages !== 'false',
  }
  detected = undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'term-images',
      description: 'Inline images in the transcript: on, off, image, blocks, auto, status',
    })
    $.clock.every(DRAFT_POLL_MS, () => void checkDraft($))
    $.clock.every(MENTION_POLL_MS, () => void checkMentions($))

    return next(e)
  })

  on('command.run', { command: 'term-images' }, async ($, e) => {
    const word = e.args.trim().toLowerCase()
    const chosen: TermImagesMode | null | undefined =
      word === 'on' ? 'auto' : MODES.find(one => one === word)
    if (chosen !== undefined) {
      await update($, modeOverride, () => chosen)
    } else if (word !== '' && word !== 'status') {
      return { text: `Unknown: ${word}. Use on, off, image, blocks, auto or status.` }
    }
    const mode = await modeFor($)
    const why = await read($, imageless)
    const how =
      mode === 'image'
        ? 'pictures (kitty graphics)'
        : mode === 'blocks'
          ? 'half-block colour cells'
          : 'off'
    const fix = why === null ? '' : /tmux/i.test(why)
      ? ' In tmux 3.3 or later, `set -g allow-passthrough on` and `set -g focus-events on` let it.'
      : ' In a terminal that draws kitty graphics with Unicode placeholders (not inside screen or tmux), starting Claude Code with CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1 lets it.'
    const fallback = mode === 'blocks' && why !== null ? `\nClaude Code draws no pictures in this terminal (${why}).${fix}` : ''

    return { text: `Inline images: ${how}.${fallback}` }
  })

  on('prompt.submit', async ($, e, next) => {
    const list = await read($, drafts)
    if (list.length > 0) {
      // The sent row is drawn from these files when nothing else has its images.
      const session = await $.session.id()
      if (sentSession !== session) {
        sentSession = session
        sentFiles.clear()
      }
      for (const one of list) {
        if (one.path !== null && one.format !== null) {
          sentFiles.set(one.n, { path: one.path, format: one.format })
        }
      }
      await update($, drafts, () => [])
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.hasSurvey) {
      return next(e)
    }
    const list = await read($, drafts)
    const mode = list.length === 0 ? 'off' : await modeFor($)
    if (mode === 'off') {
      return next(e)
    }
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const engine = await next(e)
    await followRedraws($, e.requestId)
    const boxes = fitTiles(list.map(one => one.size), e.props.maxRows, e.props.bodyColumns)
    const isFileless = (await read($, fileless)) !== null || !(await terminal($)).readsFiles
    // A file the terminal reads costs the drawing nothing; bytes share its budget.
    const share = list.filter(one => !isFileDrawn(one, mode, isFileless)).length
    const tiles = await Promise.all(
      list.map(async (one, i) => (
        <Box flexDirection="column" alignItems="center" borderStyle="round" borderDimColor>
          {await draftPicture($, ui, { site: e.requestId, isOnScreen: true }, one, boxes[i] ?? { columns: 4, rows: 1 }, mode, isFileless, share, e.viewport)}
          <Text dimColor>#{one.n}</Text>
        </Box>
      )),
    )

    return (
      <Box flexDirection="column">
        {engine}
        <Box flexDirection="row" columnGap={1}>
          {tiles}
        </Box>
      </Box>
    )
  })

  // A pasted image is a block of the user row as it is appended; keep it by
  // the row's uuid before the row is stored, so its first drawing has it.
  on('session.append', async ($, e, next) => {
    if (e.message.role === 'user') {
      const pictures = topLevelImages(e.message.content)
      if (pictures.length > 0) {
        heldPrompts.set(rowKey(e.uuid), pictures)
        trace($, `append ${e.door} ${e.uuid}: ${pictures.length} image(s)`)
        await $.state
          .set({ ...promptPictures, id: rowKey(e.uuid) }, pictures)
          .catch((error: unknown) => trace($, `state.set ${e.uuid}: ${String(error)}`))
      }
    }

    return next(e)
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal') {
      return next(e)
    }
    const mode = await modeFor($)
    if (mode === 'off') {
      return next(e)
    }
    const at = placeOf(e)
    const pictures = await promptImages($, at, e.props.text)
    traceOnce($, `UserMessage ${e.requestId}: ${pictures.length} image(s), expanded ${String(e.props.isExpanded)}`)
    if (pictures.length === 0) {
      return next(e)
    }
    // The row's images come in the order of its tags; with as many tags, each is named by its own.
    const numbers = imageNumbers(e.props.text)
    const found = pictures.map((picture, i) => ({
      id: `${e.requestId}#${i}`,
      picture,
      label: numbers.length === pictures.length ? `Image #${numbers[i]}` : undefined,
    }))

    return withPictures($, $.ui.resolve(e), await next(e), at, found, mode, e.viewport, e.props.isExpanded)
  })

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isErrored) {
      return next(e)
    }
    const found = imagesIn(e.props.output, e.props.tool_use_id)
    if (found.length === 0) {
      return next(e)
    }
    rememberResultRow(e.props.tool_use_id)
    const mode = await modeFor($)
    traceOnce($, `ToolResult ${e.props.tool} ${e.props.tool_use_id}: ${found.length} image(s), ${mode}, expanded ${String(e.props.isExpanded)}`)
    if (mode === 'off') {
      return next(e)
    }

    return withPictures($, $.ui.resolve(e), await next(e), placeOf(e), found, mode, e.viewport, e.props.isExpanded === true)
  })

  // Reads fold into one count line (`Read 2 files`); the pictures go under it.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    if (e.surface === 'terminal' && e.props.isExpanded) {
      traceOnce($, `ToolGroup ${e.requestId}: expanded, ${e.props.calls.length} call(s)`)
    }
    if (e.surface !== 'terminal' || e.props.isExpanded) {
      return next(e)
    }
    const found = e.props.calls.flatMap((call, c) =>
      call.isErrored ? [] : imagesIn(call.output, call.tool_use_id ?? `${e.requestId}:${c}`, readPath(call.tool, call.input)),
    )
    if (found.length === 0) {
      return next(e)
    }
    const mode = await modeFor($)
    traceOnce($, `ToolGroup ${e.requestId}: ${found.length} image(s), ${mode}`)
    if (mode === 'off') {
      return next(e)
    }

    return withPictures($, $.ui.resolve(e), await next(e), placeOf(e), found, mode, e.viewport)
  })

  // A group unfolded in place (a click on it in fullscreen) draws each call as a
  // ToolUse row with its result inline: no ToolResult, so the pictures go here.
  // A standalone row (the ctrl+o transcript) has a ToolResult that draws them.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isExpanded !== true || e.props.isErrored || e.props.output === undefined) {
      return next(e)
    }
    const found = imagesIn(e.props.output, e.props.tool_use_id, readPath(e.props.tool, e.props.input))
    if (found.length === 0) {
      return next(e)
    }
    const engine = await next(e)
    const isStandalone = resultRows.has(e.props.tool_use_id)
    traceOnce($, `ToolUse ${e.props.tool} ${e.props.tool_use_id}: ${found.length} image(s), ${isStandalone ? 'its ToolResult draws them' : 'inline'}`)
    const mode = await modeFor($)
    if (isStandalone || mode === 'off') {
      return engine
    }

    return withPictures($, $.ui.resolve(e), engine, placeOf(e), found, mode, e.viewport)
  })

  // Image files a reply names (`out/cat.png`), found on disk: drawn under its text.
  // A summary of the text is left alone: the text it stands for draws them.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || !config.assistantImages || e.props.isSummary === true) {
      return next(e)
    }
    const mentions = imageMentions(e.props.text)
    if (mentions.length === 0) {
      return next(e)
    }
    const mode = await modeFor($)
    if (mode === 'off') {
      return next(e)
    }
    await followRedraws($, e.requestId)
    const files = await mentionedFiles($, e.requestId, mentions)
    // A file not there (yet, or at all) takes no place; one still being read keeps its turn.
    const there = files.filter(one => one.picture !== null)
    const shown = there.slice(0, MAX_MENTIONED)
    const more = there.length - shown.length
    const found = shown.flatMap((file): Found[] => {
      const { path, picture, version, isOutdated } = file
      if (picture === null || picture === undefined) {
        return []
      }
      const refresh = isOutdated ? () => refreshMention($, file) : undefined

      return [{ id: `${e.requestId}@${path}`, picture, path, version, refresh }]
    })
    const reading = files.filter(one => one.picture === undefined).length
    traceOnce($, `AssistantMessage ${e.requestId}: ${mentions.length} image path(s), ${there.length - reading} on disk, ${reading} being looked for`)
    if (found.length === 0) {
      return next(e)
    }
    const ui = $.ui.resolve(e)
    const drawn = await withPictures($, ui, await next(e), placeOf(e), found, mode, e.viewport)
    if (more === 0) {
      return drawn
    }
    const { Box, Text } = ui

    return (
      <Box flexDirection="column">
        {drawn}
        <Box marginLeft={2}>
          <Text dimColor>{`+${more} more`}</Text>
        </Box>
      </Box>
    )
  })
}

/** The row a drawing is for. Outside fullscreen nothing says what is on screen: every row counts as seen. */
function placeOf(e: { requestId: string; viewport?: RenderViewport; props: { onScreen?: unknown } }): Place {
  const { onScreen } = e.props

  return { site: e.requestId, isOnScreen: onScreen === undefined ? e.viewport?.isFullscreen !== true : onScreen !== null }
}

/** Has the row drawing now drawn again by `redraw`. */
async function followRedraws($: EngineInterface, site: string): Promise<void> {
  await $.state.get({ ...redraws, id: rowKey(site) })
}

/** Draws those rows again, and no other. */
async function redraw($: EngineInterface, sites: Iterable<string>): Promise<void> {
  const ids = new Set([...sites].map(rowKey))
  try {
    await Promise.all([...ids].map(id => update($, { ...redraws, id }, count => (count ?? 0) + 1)))
  } catch (error) {
    trace($, `redraw: ${String(error)}`)
    $.ui.invalidate('ui.render')
  }
}

/**
 * The files the reply `site` names, resolved from the session's folder, each
 * with the picture it had when the reply was first drawn: a file written again
 * later shows its new picture in the replies after that, not in this one.
 */
async function mentionedFiles(
  $: EngineInterface,
  site: string,
  mentions: readonly Mention[],
): Promise<Mentioned[]> {
  const [cwd, home, info] = await Promise.all([
    $.session.cwd(),
    $.env.get('HOME').then(async value => value ?? (await $.env.get('USERPROFILE'))),
    $.session.info().catch(() => undefined),
  ])
  const place = { cwd, home, isWindows: info?.platform === 'windows' }
  const seen = new Set<string>()

  return mentions.flatMap(({ path, format }) => {
    const resolved = resolveMention(path, place)
    if (seen.has(resolved)) {
      return []
    }
    seen.add(resolved)
    const key = `${rowKey(site)}@${resolved}`
    let file = mentioned.get(key)
    if (file === undefined) {
      file = {
        site: rowKey(site),
        path: resolved,
        format,
        version: undefined,
        picture: undefined,
        failures: 0,
        isSettled: false,
        checked: undefined,
        isOutdated: false,
      }
      mentioned.set(key, file)
      const added = file
      // From a timer, as `made` does: a dropped drawing aborts what it started.
      $.clock.after(0, () => void followMentions($, [added]))
    }

    return [file]
  })
}

/** Looks again at the named files: all but those with nothing left to learn. */
async function checkMentions($: EngineInterface): Promise<void> {
  if (isCheckingMentions) {
    return
  }
  isCheckingMentions = true
  try {
    await followMentions($, [...mentioned.values()].filter(file => !file.isSettled || (file.picture && !file.isOutdated)))
  } finally {
    isCheckingMentions = false
  }
}

async function followMentions($: EngineInterface, files: readonly Mentioned[]): Promise<void> {
  // Many replies may name one file: it is looked at once for all of them.
  const stats = new Map<string, Promise<FsStat | undefined>>()
  try {
    const changed = await Promise.all(
      files.map(async file => {
        const looked = stats.get(file.path) ?? $.fs.stat(file.path).catch(() => undefined)
        stats.set(file.path, looked)

        return followMention($, file, await looked)
      }),
    )
    if (changed.includes(true)) {
      const sites = files.filter((_, i) => changed[i]).map(file => file.site)
      await redraw($, [...sites, ...releaseOldest()])
    }
  } catch (error) {
    trace($, `mentions: ${String(error)}`)
  }
}

/**
 * Settles a named file's picture once it has one, and after that tells whether
 * the file still holds it; answers whether what is drawn changed.
 */
async function followMention($: EngineInterface, file: Mentioned, stat: FsStat | undefined): Promise<boolean> {
  if (stat === undefined) {
    const isFirstLook = file.picture === undefined
    file.picture ??= null
    // Deleted since it was read: its picture stays.
    file.isSettled = file.picture !== null

    return isFirstLook
  }
  const version = `${stat.mtimeMs}-${stat.size}`
  const isWhole = await isWritten($, stat)
  if (file.isSettled) {
    if (version === file.checked || !isWhole) {
      return false
    }
    // Written again with the same bytes, the file still holds this picture.
    const current = await contentsOf($, file, version)
    file.checked = version
    file.isOutdated = current?.data !== file.picture?.data

    return file.isOutdated
  }
  const isUnread = version !== file.version || !file.picture
  if (isUnread) {
    const picture = await contentsOf($, file, version)
    file.failures = picture === null ? file.failures + 1 : 0
    file.version = version
    file.picture = picture
  }
  file.checked = version
  file.isSettled = file.picture ? isWhole : file.failures > MAX_RETRIES

  return isUnread
}

/** Whether the file was last changed long enough ago to be whole. */
async function isWritten($: EngineInterface, stat: FsStat): Promise<boolean> {
  return Math.abs((await $.clock.now()) - stat.mtimeMs) >= WRITING_MS
}

/** Draws the file as it is now in place of the picture the reply kept, which stays where that cannot be read. */
async function refreshMention($: EngineInterface, file: Mentioned): Promise<void> {
  try {
    const stat = await $.fs.stat(file.path)
    const version = `${stat.mtimeMs}-${stat.size}`
    const picture = await contentsOf($, file, version)
    if (picture === null) {
      throw new Error(`${file.path} could not be read`)
    }
    // One still being written is followed on by the next look.
    const isSettled = await isWritten($, stat)
    Object.assign(file, { version, picture, checked: version, failures: 0, isSettled, isOutdated: false })
    await redraw($, [file.site, ...releaseOldest()])
  } catch (error) {
    $.ui.log(`term-images: could not refresh the picture: ${briefly(error)}`)
  }
}

/** The file's picture at that version: another reply's, or read once for all that ask. */
function contentsOf($: EngineInterface, { path, format }: Mentioned, version: string): Promise<TermImagesPicture | null> {
  for (const other of mentioned.values()) {
    if (other.path === path && other.version === version && other.picture) {
      return Promise.resolve(other.picture)
    }
  }
  const key = `${path}@${version}`
  const held = beingRead.get(key)
  if (held !== undefined) {
    return held
  }
  const bytes = readMentioned($, path, format).finally(() => beingRead.delete(key))
  beingRead.set(key, bytes)

  return bytes
}

/** Lets go of the oldest replies' pictures past MENTIONED_CHARACTERS: those replies, which it answers, draw none. */
function releaseOldest(): string[] {
  const released: string[] = []
  const kept = new Set<TermImagesPicture>()
  let characters = 0
  for (const file of [...mentioned.values()].reverse()) {
    if (!file.picture || kept.has(file.picture)) {
      continue
    }
    if (characters + file.picture.data.length > MENTIONED_CHARACTERS) {
      file.picture = null
      file.isSettled = true
      released.push(file.site)
      continue
    }
    characters += file.picture.data.length
    kept.add(file.picture)
  }

  return released
}

async function readMentioned($: EngineInterface, path: string, format: TermImagesFormat): Promise<TermImagesPicture | null> {
  const data = await $.fs.read(path, { as: 'bytes' }).then(
    ({ base64 }) => base64,
    (error: unknown) => {
      trace($, `shrinking ${path}, not read whole: ${briefly(error)}`)
      return undefined
    },
  )
  if (data !== undefined) {
    return { mediaType: MEDIA_TYPES[format], data }
  }
  // Past what $.fs.read takes (4 MiB): a smaller PNG of it, made from the file.
  try {
    return { mediaType: 'image/png', data: await shrinkFile($, path, SHRUNK_SIDE) }
  } catch (error) {
    trace($, `mention ${path}: ${briefly(error)}`)
    return null
  }
}

// The file $1 -> a PNG of it, its longest side at most $2, as base64 on stdout.
const SHRINK = `set -e
d=$(mktemp -d "\${TMPDIR:-/tmp}/term-images.XXXXXX"); trap 'rm -rf "$d"' EXIT
f=$1
# Git Bash on Windows: a native magick.exe opens C:/... paths, not /tmp/...
if command -v cygpath >/dev/null 2>&1; then d=$(cygpath -m "$d"); f=$(cygpath -m "$f"); fi
if command -v sips >/dev/null 2>&1; then sips -s format png -Z "$2" "$f" --out "$d/out" >/dev/null
elif command -v magick >/dev/null 2>&1; then magick "$f[0]" -resize "$2x$2>" -depth 8 "png:$d/out"
else echo "neither sips nor ImageMagick is installed" >&2; exit 3; fi
base64 < "$d/out" | tr -d '\\n'`

async function shrinkFile($: EngineInterface, path: string, side: number): Promise<string> {
  const sh = await shellFor($)
  const { exitCode, stdout, stderr, isStdoutTruncated } = await $.process
    .run([sh, '-c', SHRINK, 'term-images', path, String(side)], { timeoutMs: 20_000 })
    .catch((error: unknown) => {
      throw new Error(`${sh}: ${briefly(error)}`)
    })
  if (exitCode !== 0 || isStdoutTruncated) {
    throw new Error(`${sh}: ${stderr.trim().slice(0, 200) || (isStdoutTruncated ? 'too large' : `exit ${exitCode}`)}`)
  }

  return stdout.trim()
}

async function withPictures(
  $: EngineInterface,
  ui: Elements['terminal'],
  engine: RenderElement,
  at: Place,
  found: readonly Found[],
  mode: 'image' | 'blocks',
  viewport: RenderViewport | undefined,
  isRowExpanded = false,
): Promise<RenderElement> {
  const { Box, Markdown } = ui
  const width = Math.max(8, (viewport?.columns ?? 80) - 6)
  const small = { columns: Math.min(config.maxColumns, width), rows: config.maxRows }
  // Large: the terminal's width, and most of its height.
  const large = { columns: width, rows: Math.max(config.maxRows, (viewport?.rows ?? 40) - 8) }
  await followRedraws($, at.site)
  const expanded = await read($, expandedIds)
  const drawn = await Promise.all(
    found.map(async one => {
      const isPressed = expanded.includes(one.id)
      const size = isRowExpanded || isPressed ? large : small
      const contentId = one.version === undefined ? one.id : `${one.path}@${one.version}`
      const picture = await drawPicture($, ui, at, one.id, contentId, one.picture, mode, size.columns, size.rows, viewport, found.length)
      const links = captionLinks(one)
      // A picture already drawn at its own size draws no larger: nothing to expand.
      // Its size is known once converted; the redraw after adds the link.
      const png = normalized($, at, contentId, one.picture)
      const canGrow = png !== null && png !== undefined && !isSameBox(fit(png, small.columns, small.rows), fit(png, large.columns, large.rows))
      // Outside fullscreen the terminal reports no clicks: only a link to a file
      // stays, which a ctrl+click lets the terminal open itself.
      const isClickable = viewport?.isFullscreen !== false
      const text = captionText(one, links, {
        // The row's own expansion (ctrl+o) leaves nothing to toggle.
        canExpand: canGrow && !isRowExpanded && isClickable,
        isPressed,
        canOpen: isClickable || one.path !== undefined,
        canRefresh: isClickable,
        columns: png === null || png === undefined ? size.columns : fit(png, size.columns, size.rows).columns,
      })

      return (
        <Box key={one.id} flexDirection="column">
          {picture}
          {text !== '' ? (
            <Markdown
              key={`caption:${one.id}`}
              dimColor
              text={text}
              pressableLinks={[links.expand, links.open, links.refresh]}
              onLinkPress={link => pressCaption($, one, links, link.href)}
            />
          ) : null}
        </Box>
      )
    }),
  )

  return (
    <Box flexDirection="column">
      {engine}
      {/* Side by side, wrapping onto the next row when the terminal runs out of width. */}
      <Box flexDirection="row" flexWrap="wrap" columnGap={1} rowGap={1} marginLeft={2}>
        {drawn}
      </Box>
    </Box>
  )
}

type CaptionLinks = { expand: string; open: string; refresh: string }

/**
 * A picture's caption: one link opening it, its file's name (cut to the
 * picture's width) with the open icon, then the expand icon: `cat.png ↗ ↕`.
 * A picture with no file has its label in the name's place (a paste's
 * `Image #2 ↗ ↕`), or the icons alone. With icons none, words, and
 * the name alone opens it: `cat.png · expand`, or `open · expand`. Last, where
 * the file has changed since, the refresh icon: `cat.png ↗ ↕ ↻`, or with no
 * clicks to press it, a mark: `cat.png ↗ ≠`.
 */
function captionText(
  one: Found,
  links: CaptionLinks,
  how: { canExpand: boolean; isPressed: boolean; canOpen: boolean; canRefresh: boolean; columns: number },
): string {
  const labels = LABELS[config.icons]
  const separator = config.icons === 'none' ? ' · ' : ' '
  const expand = how.isPressed ? labels.collapse : labels.expand
  // An icon may take two columns where its font draws it wide.
  const labelWidth = (label: string): number => (config.icons === 'none' ? textWidth(label) : 2)
  const expandWidth = how.canExpand ? separator.length + labelWidth(expand) : 0
  const refresh = one.refresh === undefined ? undefined : how.canRefresh ? labels.refresh : labels.outdated
  const refreshWidth = refresh === undefined ? 0 : separator.length + labelWidth(refresh)
  const openWidth = config.icons === 'none' ? 0 : 1 + labelWidth(labels.open)
  const name =
    one.path === undefined ? one.label : shortened(fileName(one.path), Math.max(MIN_NAME_COLUMNS, how.columns - openWidth - expandWidth - refreshWidth))
  // Words need no "open" beside a name: the name is the link. An icon marks it as one.
  const open = name === undefined ? labels.open : config.icons === 'none' ? escapeMarkdown(name) : `${escapeMarkdown(name)} ${labels.open}`

  return [
    ...(how.canOpen ? [`[${open}](${links.open})`] : []),
    ...(how.canExpand ? [`[${expand}](${links.expand})`] : []),
    ...(refresh === undefined ? [] : [how.canRefresh ? `[${refresh}](${links.refresh})` : refresh]),
  ].join(separator)
}

/** The text with what markdown reads as markup (`_`, `*`, brackets) escaped. */
function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>#!|~]/g, '\\$&')
}

function rememberResultRow(id: string): void {
  resultRows.add(id)
  for (const oldest of resultRows) {
    if (resultRows.size <= CACHE_ENTRIES * 8) {
      break
    }
    resultRows.delete(oldest)
  }
}

function isSameBox(a: Box, b: Box): boolean {
  return a.columns === b.columns && a.rows === b.rows
}

/**
 * A picture's caption links. `open` is the file's own URL when its file is
 * known, so a terminal that opens links itself (a ctrl+click) opens it too.
 * The others are fragments: drawn as links (a scheme of our own would be
 * drawn with its URL beside it), and a terminal opening one opens nothing.
 */
function captionLinks(one: Found): CaptionLinks {
  const id = encodeURIComponent(one.id)

  return {
    expand: `#term-images-expand-${id}`,
    open: one.path === undefined ? `#term-images-open-${id}` : fileUrl(one.path),
    refresh: `#term-images-refresh-${id}`,
  }
}

function fileUrl(path: string): string {
  const slashed = path.replace(/\\/g, '/')

  return encodeURI(/^[A-Za-z]:/.test(slashed) ? `file:///${slashed}` : `file://${slashed}`)
}

/** A click on a caption link (where the terminal reports clicks: fullscreen). */
async function pressCaption($: EngineInterface, one: Found, links: CaptionLinks, href: string): Promise<void> {
  if (href === links.expand) {
    await update($, expandedIds, list => (list.includes(one.id) ? list.filter(id => id !== one.id) : [...list, one.id]))
  } else if (href === links.open) {
    await openPicture($, one)
  } else if (href === links.refresh) {
    await one.refresh?.()
  }
}

/** Opens the picture in the system's default viewer: its file, or a copy of its bytes. */
async function openPicture($: EngineInterface, one: Found): Promise<void> {
  try {
    const path = one.path ?? (await savedCopy($, one))
    const platform = (await $.session.info().catch(() => undefined))?.platform
    const argv =
      platform === 'windows'
        ? ['explorer.exe', path.replace(/\//g, '\\')]
        : platform === 'macos'
          ? ['open', path]
          : ['xdg-open', path]
    const ran = await $.process.run(argv, { timeoutMs: 10_000 })
    // explorer.exe answers 1 when it has opened the file.
    if (ran.exitCode !== 0 && platform !== 'windows') {
      throw new Error(`${argv[0]}: ${ran.stderr.trim() || `exit ${ran.exitCode}`}`)
    }
    trace($, `open ${one.id}: ${path}`)
  } catch (error) {
    $.ui.log(`term-images: could not open the picture: ${briefly(error)}`)
  }
}

// base64 on stdin -> the file $1, its folder made.
const SAVE = `set -e
p=$1
if command -v cygpath >/dev/null 2>&1; then p=$(cygpath -u "$p"); fi
mkdir -p "$(dirname "$p")"
base64 -d > "$p" 2>/dev/null || base64 -D > "$p"`

/** The picture's bytes as a file in the temp folder, for a viewer to open. */
async function savedCopy($: EngineInterface, one: Found): Promise<string> {
  const base = ((await $.env.get('TEMP')) ?? (await $.env.get('TMPDIR')) ?? '/tmp').replace(/[\\/]+$/, '')
  const format = FORMATS.find(each => MEDIA_TYPES[each] === one.picture.mediaType) ?? 'png'
  const path = `${base}/term-images/${one.id.replace(/[^\w-]/g, '_')}.${format}`
  const sh = await shellFor($)
  const ran = await $.process
    .run([sh, '-c', SAVE, 'term-images', path], { stdin: one.picture.data, timeoutMs: 20_000 })
    .catch((error: unknown) => {
      throw new Error(`${sh}: ${briefly(error)}`)
    })
  if (ran.exitCode !== 0) {
    throw new Error(`${sh}: ${ran.stderr.trim() || `exit ${ran.exitCode}`}`)
  }

  return path
}

/** `id` is the picture's place in the row; `contentId` what its conversions are kept under. */
async function drawPicture(
  $: EngineInterface,
  ui: Elements['terminal'],
  at: Place,
  id: string,
  contentId: string,
  picture: TermImagesPicture,
  mode: 'image' | 'blocks',
  maxColumns: number,
  maxRows: number,
  viewport: RenderViewport | undefined,
  share: number,
): Promise<RenderElement> {
  const { Box: Frame, Image, Raster, Text } = ui
  const png = normalized($, at, contentId, picture)
  if (png === undefined) {
    return <Text key={id} dimColor>[{picture.mediaType}: …]</Text>
  }
  if (png === null) {
    const why = failures.get(contentId)
    return <Text key={id} dimColor>[{picture.mediaType}: could not be drawn{why === undefined ? '' : `: ${why}`}]</Text>
  }
  const box = fit(png, maxColumns, maxRows)
  const alt = `[image ${png.width}×${png.height}]`
  // Its place kept while the last step is made, so the rows do not jump.
  const waiting = (
    <Frame key={id} width={box.columns} height={box.rows} alignItems="center" justifyContent="center">
      <Text dimColor>…</Text>
    </Frame>
  )
  if (mode === 'image') {
    const shown = scaled($, at, contentId, png, box, share)
    if (shown === undefined) {
      return waiting
    }
    if (shown === null) {
      return <Text key={id} dimColor>{alt}</Text>
    }
    probe($, at.site, id, { png: shown.data }, box, viewport)
    return <Image key={id} source={{ png: shown.data }} columns={box.columns} rows={box.rows} alt={alt} />
  }
  const cells = rasterCells($, at, contentId, png, box)
  if (cells === undefined) {
    return waiting
  }

  return cells === null ? (
    <Text dimColor>{alt}</Text>
  ) : (
    <Raster key={id} columns={box.columns} rows={box.rows} cells={cells} />
  )
}

// Keeps `drafts` in step with the `[Image #N]` tags in the prompt box.
async function checkDraft($: EngineInterface): Promise<void> {
  if (isCheckingDraft) {
    return
  }
  isCheckingDraft = true
  try {
    const numbers = imageNumbers((await $.prompt.read()).text)
    const key = numbers.join(',')
    if (key === shownDraft) {
      return
    }
    if (key !== lookingFor) {
      lookingFor = key
      draftLooks = 0
    }
    const dir = numbers.length === 0 ? undefined : await imagesDir($)
    const list = await Promise.all(numbers.map(n => describeDraft($, dir, n)))
    // A tag's file lands a moment after it: look again, a while, for one missing.
    draftLooks += 1
    const isWhole = list.every(one => one.path !== null)
    shownDraft = isWhole || draftLooks >= DRAFT_LOOKS ? key : undefined
    if (JSON.stringify(list) !== JSON.stringify(await read($, drafts))) {
      if (list.length > 0) {
        trace($, `draft: ${list.map(one => `#${one.n} ${one.format ?? 'not found'}`).join(', ')}`)
      }
      await update($, drafts, () => list)
    }
  } catch (error) {
    trace($, `draft: ${String(error)}`)
  } finally {
    isCheckingDraft = false
  }
}

// Claude Code keeps each pasted image as <temp root>/<project>/<session>/images/
// <n>.<ext>. The temp root is <CLAUDE_CODE_TMPDIR or /tmp>/claude-<uid> (claude-0
// where there is no uid), and on Windows, which has no uid, <TEMP>\claude.
// The project folder is named after a directory that may since have moved, so
// the session's folder is found by its id.
async function imagesDir($: EngineInterface): Promise<string | undefined> {
  const session = await $.session.id()
  if (imagesAt?.session === session) {
    return imagesAt.dir
  }
  const chosen = await $.env.get('CLAUDE_CODE_TMPDIR')
  const bases = chosen !== undefined ? [chosen] : ['/tmp', await $.env.get('TEMP'), await $.env.get('TMP')]
  const seen = new Set<string>()
  for (const one of bases) {
    const base = one?.replace(/[\\/]+$/, '')
    if (base === undefined || base === '' || seen.has(base)) {
      continue
    }
    seen.add(base)
    for (const root of await dirsIn($, base)) {
      if (root !== 'claude' && !root.startsWith('claude-')) {
        continue
      }
      for (const project of await dirsIn($, `${base}/${root}`)) {
        const dir = `${base}/${root}/${project}/${session}/images`
        if (await $.fs.exists(dir)) {
          imagesAt = { session, dir }
          trace($, `pasted images: ${dir}`)
          return dir
        }
      }
    }
  }

  return undefined
}

async function dirsIn($: EngineInterface, path: string): Promise<string[]> {
  const entries = await $.fs.list(path).catch(() => [])

  return entries.filter(entry => entry.kind === 'dir').map(entry => entry.name)
}

async function describeDraft($: EngineInterface, dir: string | undefined, n: number): Promise<TermImagesDraft> {
  if (dir !== undefined) {
    for (const format of FORMATS) {
      const path = `${dir}/${n}.${format}`
      if (await $.fs.exists(path)) {
        const size = await sizeOf($, path)
        // Unreadable yet: the file is still being written.
        return size === undefined ? { n, path: null, format: null, size: null } : { n, path, format, size }
      }
    }
  }

  return { n, path: null, format: null, size: null }
}

/** The file's pixel size; null past what `$.fs.read` takes, undefined while it does not parse. */
async function sizeOf($: EngineInterface, path: string): Promise<TermImagesDraft['size'] | undefined> {
  if (draftSizes.has(path)) {
    return draftSizes.get(path)
  }
  const size = await $.fs.read(path, { as: 'bytes' }).then(
    ({ base64 }) => imageSize(fromBase64(base64)) ?? undefined,
    () => null,
  )
  if (size !== undefined) {
    draftSizes.set(path, size)
  }

  return size
}

/** Whether a tile is drawn from its file, which the terminal reads itself: a PNG, as a picture. */
function isFileDrawn(one: TermImagesDraft, mode: Mode, isFileless: boolean): boolean {
  return mode === 'image' && one.format === 'png' && !isFileless
}

async function draftPicture(
  $: EngineInterface,
  ui: Elements['terminal'],
  at: Place,
  one: TermImagesDraft,
  box: Box,
  mode: 'image' | 'blocks',
  isFileless: boolean,
  share: number,
  viewport: RenderViewport | undefined,
): Promise<RenderElement> {
  const { Box: Frame, Image, Text } = ui
  const blank = (
    <Frame width={box.columns} height={box.rows} alignItems="center" justifyContent="center">
      <Text dimColor wrap="truncate">
        no preview
      </Text>
    </Frame>
  )
  if (one.path === null || one.format === null) {
    return blank
  }
  if (isFileDrawn(one, mode, isFileless)) {
    const key = `draft-${one.n}`
    const source: ImageSource = { file: one.path, format: 'png' }
    probe($, at.site, key, source, box, viewport)
    return <Image key={key} source={source} columns={box.columns} rows={box.rows} alt={`[Image #${one.n}]`} />
  }
  // Another format, half blocks, or a terminal that cannot read the file: its bytes, converted.
  const picture = await fileBytes($, one.path, one.format)
  if (picture === null) {
    return blank
  }

  const id = `draft:${one.path}`

  return drawPicture($, ui, at, id, id, picture, mode, box.columns, box.rows, viewport, share)
}

function fileBytes($: EngineInterface, path: string, format: TermImagesFormat): Promise<TermImagesPicture | null> {
  return cached(draftBytes, path, () =>
    $.fs.read(path, { as: 'bytes' }).then(
      ({ base64 }) => ({ mediaType: MEDIA_TYPES[format], data: base64 }),
      () => null,
    ),
  )
}

async function modeFor($: EngineInterface): Promise<Mode> {
  const chosen = (await read($, modeOverride)) ?? config.mode
  if (chosen !== 'auto') {
    return chosen
  }
  if ((await read($, imageless)) !== null) {
    return 'blocks'
  }
  return (await terminal($)).mode
}

function terminal($: EngineInterface): Promise<Terminal> {
  detected ??= detect($)

  return detected
}

// A first guess at where Claude Code draws an Image as a picture: kitty and
// Ghostty (and terminals built on it, such as herdr desktop), iTerm2 3.5 under
// fullscreen rendering, tmux with passthrough on, and anywhere with
// CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1. Where it does not after all (iTerm2
// outside fullscreen, tmux without passthrough), the probe's answer turns
// `auto` to blocks. iTerm2 and tmux take bytes only: a file source draws the alt.
// GNU screen passes no graphics through at all.
async function detect($: EngineInterface): Promise<Terminal> {
  const [program, lcTerminal, kitty, term, tmux, screen, force] = await Promise.all([
    $.env.get('TERM_PROGRAM'),
    $.env.get('LC_TERMINAL'),
    $.env.get('KITTY_WINDOW_ID'),
    $.env.get('TERM'),
    $.env.get('TMUX'),
    $.env.get('STY'),
    $.env.get('CLAUDE_CODE_FORCE_TERMINAL_IMAGES'),
  ])
  const isTmux = tmux !== undefined && tmux !== ''
  const isITerm = program === 'iTerm.app' || lcTerminal === 'iTerm2'
  const isKittyGraphics = program === 'ghostty' || kitty !== undefined || term === 'xterm-kitty' || term === 'xterm-ghostty'
  const isScreen = screen !== undefined && screen !== ''
  const canDraw = !isScreen && (force === '1' || isTmux || isITerm || isKittyGraphics)
  const found: Terminal = { mode: canDraw ? 'image' : 'blocks', readsFiles: !isTmux && !isITerm }
  trace($, `terminal: ${program ?? lcTerminal ?? term ?? 'unknown'}${isTmux ? ' in tmux' : ''}: ${found.mode}${found.readsFiles ? '' : ', bytes only'}`)

  return found
}

async function promptImages(
  $: EngineInterface,
  at: Place,
  text: string,
): Promise<TermImagesPicture[]> {
  const id = at.site
  const { value } = await $.state.get({ ...promptPictures, id: rowKey(id) })
  if (value !== undefined && value.length > 0) {
    return value
  }
  const held = heldPrompts.get(rowKey(id))
  if (held !== undefined) {
    return held
  }
  if (!/\[Image/.test(text)) {
    return []
  }
  await followRedraws($, id)
  // Not in the transcript (yet, or it cannot be read): looked for again a while later.
  const found = made(
    $,
    at,
    `row:${id}`,
    () =>
      fromTranscript($, id).catch((error: unknown): TermImagesPicture[] => {
        trace($, `transcript ${id}: ${String(error)}`)
        return []
      }),
    value => value.length === 0,
  )
  if (found !== undefined && found.length > 0) {
    return found
  }

  return sentImages($, text)
}

/**
 * The row's `[Image #N]` images from the files they were sent from: what is
 * left when its append went unseen (another mod ahead did not pass it on).
 */
async function sentImages($: EngineInterface, text: string): Promise<TermImagesPicture[]> {
  if (sentFiles.size === 0 || sentSession !== (await $.session.id())) {
    return []
  }
  const pictures = await Promise.all(
    imageNumbers(text).map(n => {
      const file = sentFiles.get(n)
      return file === undefined ? null : fileBytes($, file.path, file.format)
    }),
  )

  return pictures.filter((one): one is TermImagesPicture => one !== null)
}

async function fromTranscript($: EngineInterface, id: string): Promise<TermImagesPicture[]> {
  return topLevelImages((await findRow($, id))?.message?.content)
}

/** The transcript's prompt row with images under `id` (or the id it is drawn under). */
async function findRow($: EngineInterface, id: string): Promise<TranscriptRow | undefined> {
  const rows = await transcriptRows($, 'uuid', rowKey(id))

  return rows.find(row =>
    typeof row.uuid === 'string' &&
    rowKey(row.uuid) === rowKey(id) &&
    topLevelImages(row.message?.content).length > 0,
  )
}

/** The session's transcript rows with a `field` that starts with `value`. */
async function transcriptRows($: EngineInterface, field: 'uuid' | 'tool_use_id', value: string): Promise<TranscriptRow[]> {
  const session = await $.session.id()
  const { exitCode, stdout } = await $.process.run([await shellFor($), '-c', FIND_ROW, 'term-images', value, session, field])

  return exitCode === 0 ? stdout.split('\n').map(parseRow).filter(row => row !== undefined) : []
}

/**
 * The picture `id` (`<tool_use_id>#<n>`, as `imagesIn` names it) as the
 * transcript has it, not as its file is by now; undefined where it has none.
 */
async function resultPicture($: EngineInterface, id: string): Promise<TermImagesPicture | undefined> {
  const [, call, n] = /^(.+)#(\d+)$/.exec(id) ?? []
  if (call === undefined) {
    return undefined
  }
  for (const row of await transcriptRows($, 'tool_use_id', call)) {
    for (const output of [row.toolUseResult, row.message?.content]) {
      const picture = imagesIn(output, call)[Number(n)]?.picture
      if (picture !== undefined && isImageData(picture.data)) {
        return picture
      }
    }
  }

  return undefined
}

// The transcript draws a user row under an id derived from the stored row's:
// the same uuid with its last group zeroed. Rows are matched on the rest.
function rowKey(id: string): string {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id.slice(0, 23) : id
}

type TranscriptRow = { uuid?: unknown; message?: { content?: unknown }; toolUseResult?: unknown }

function parseRow(line: string): TranscriptRow | undefined {
  try {
    return JSON.parse(line) as TranscriptRow
  } catch {
    return undefined
  }
}

/** The image blocks directly in a row's content (not inside a tool result). */
function topLevelImages(content: unknown): TermImagesPicture[] {
  if (!Array.isArray(content)) {
    return []
  }

  return content.flatMap(block => {
    const picture = asPicture(block)
    return picture === undefined ? [] : [picture]
  })
}

/** Every image in a tool's result, however that tool spells one. */
function imagesIn(output: unknown, id: string, path?: string): Found[] {
  const pictures: TermImagesPicture[] = []
  collect(output, pictures, 0)

  // A path names the one file a Read read; several pictures came from elsewhere.
  return pictures.map((picture, i) => ({ id: `${id}#${i}`, picture, ...(path !== undefined && pictures.length === 1 ? { path } : {}) }))
}

/** The file a Read call read, from its input. */
function readPath(tool: string, input: unknown): string | undefined {
  if (tool !== 'Read' || input === null || typeof input !== 'object') {
    return undefined
  }
  const path = (input as { file_path?: unknown }).file_path

  return typeof path === 'string' && path !== '' ? path : undefined
}

function collect(value: unknown, into: TermImagesPicture[], depth: number): void {
  if (depth > 6 || value === null || typeof value !== 'object') {
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collect(item, into, depth + 1)
    }
    return
  }
  const picture = asPicture(value)
  if (picture !== undefined) {
    into.push(picture)
    return
  }
  for (const item of Object.values(value)) {
    collect(item, into, depth + 1)
  }
}

// The Messages API's `{ source: { data, media_type } }`, MCP's `{ data,
// mimeType }`, and the Read tool's `{ file: { base64, type } }`.
function asPicture(block: unknown): TermImagesPicture | undefined {
  if (block === null || typeof block !== 'object') {
    return undefined
  }
  const one = block as Record<string, unknown>
  if (one.type !== 'image') {
    return undefined
  }
  const source = one.source as Record<string, unknown> | undefined
  if (typeof source?.data === 'string') {
    return { mediaType: String(source.media_type ?? 'image/png'), data: source.data }
  }
  if (typeof one.data === 'string') {
    return { mediaType: String(one.mimeType ?? one.media_type ?? 'image/png'), data: one.data }
  }
  const file = one.file as Record<string, unknown> | undefined
  if (typeof file?.base64 === 'string') {
    return { mediaType: String(file.type ?? 'image/png'), data: file.base64 }
  }

  return undefined
}

/** An error's first line, short enough to sit beside the picture it stopped. */
function briefly(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error)).split('\n')[0]?.trim() ?? ''

  return text.length > 120 ? `${text.slice(0, 117)}...` : text
}

/** The picture as a PNG an `Image` takes; null when it cannot be; undefined while it is made. */
function normalized($: EngineInterface, at: Place, id: string, picture: TermImagesPicture): Png | null | undefined {
  // A PNG small enough passes through as it is: nothing to wait for.
  const size = pngSize(picture.data)
  if (size !== null && decodedSize(picture.data) <= MAX_PNG_BYTES) {
    return { data: picture.data, ...size }
  }

  const png = made(
    $,
    at,
    `png:${id}`,
    async (): Promise<Png | typeof NEVER | null> => {
      // Bytes that are no image: a long session's results may come without theirs.
      const isImage = isImageData(picture.data)
      const held = isImage ? picture : await resultPicture($, id).catch(() => undefined)
      if (!isImage) {
        const start = JSON.stringify(picture.data.slice(0, 60))
        trace($, `no image data ${id}: ${picture.mediaType}, ${picture.data.length} characters, starts ${start}; ${held === undefined ? 'not in the transcript' : 'found in the transcript'}`)
      }
      try {
        return await toPng($, held ?? picture)
      } catch (error) {
        trace($, `png ${id}: ${String(error)}`)
        failures.set(id, held === undefined ? 'its data is no image' : briefly(error))
        return held === undefined ? NEVER : null
      }
    },
    value => value === null,
  )

  return png === NEVER ? null : png
}

/** The picture as a PNG an `Image` takes: passed through, or converted and shrunk. */
async function toPng($: EngineInterface, picture: TermImagesPicture): Promise<Png> {
  const size = pngSize(picture.data)
  if (size !== null && decodedSize(picture.data) <= MAX_PNG_BYTES) {
    return { data: picture.data, ...size }
  }
  const sides = size === null ? ['0', '1600', '1024', '640'] : ['1600', '1024', '640']
  for (const side of sides) {
    const data = await convert($, picture.data, ['png', side, '0'])
    const converted = data === null ? null : pngSize(data)
    if (data !== null && converted !== null && decodedSize(data) <= MAX_PNG_BYTES) {
      return { data, ...converted }
    }
  }

  throw new Error('still over 2 MiB at 640 pixels')
}

/**
 * The PNG shrunk to what `box` shows, and to its part of what one drawing's
 * Image sources may carry together, which `share` pictures split.
 *
 * The parts are halves, quarters and so on, and a copy made for a larger part
 * is drawn while it fits: a group growing call by call would otherwise have
 * every picture made again for each one that joins.
 */
function scaled($: EngineInterface, at: Place, id: string, png: Png, box: Box, share: number): Png | null | undefined {
  const needed = Math.max(box.columns * CELL_PIXELS.width, box.rows * CELL_PIXELS.height)
  const side = Math.ceil(needed / 64) * 64
  const longest = Math.max(png.width, png.height)
  const keyOf = (parts: number): string => `fit:${id}@${side}/${parts}`
  let parts = 1
  while (parts < share) {
    parts *= 2
  }
  const budget = Math.floor(TREE_IMAGE_CHARACTERS / parts)
  if (longest <= side && png.data.length <= budget) {
    return png
  }
  for (let fewer = 1; fewer < parts; fewer *= 2) {
    const larger = held(keyOf(fewer)) as Png | typeof NEVER | null | undefined
    if (larger && larger !== NEVER && larger.data.length <= budget) {
      return larger
    }
  }

  const shown = made(
    $,
    at,
    keyOf(parts),
    async (): Promise<Png | typeof NEVER | null> => {
      let target = Math.min(side, longest)
      for (let tries = 0; tries < 5; tries += 1) {
        try {
          const data = await convert($, png.data, ['png', String(target), '0'])
          const size = data === null ? null : pngSize(data)
          if (data !== null && size !== null && data.length <= budget) {
            return { data, ...size }
          }
        } catch (error) {
          trace($, `scale ${id}: ${String(error)}`)
          return null
        }
        target = Math.max(16, Math.floor(target * 0.7))
      }
      trace($, `scale ${id}: still over ${budget} characters`)

      return NEVER
    },
    value => value === null,
  )

  return shown === NEVER ? null : shown
}

function rasterCells($: EngineInterface, at: Place, id: string, png: Png, box: Box): string | null | undefined {
  return made(
    $,
    at,
    `cells:${id}@${box.columns}x${box.rows}`,
    async (): Promise<string | null> => {
      try {
        const bmp = await convert($, png.data, ['bmp', String(box.columns), String(box.rows * 2)])
        if (bmp === null) {
          throw new Error('too large')
        }
        return toCells(parseBmp(fromBase64(bmp)), box)
      } catch (error) {
        trace($, `raster ${id}: ${String(error)}`)
        return null
      }
    },
    value => value === null,
  )
}

/**
 * The value under `key` once made; undefined while it is being made.
 *
 * The work starts from a timer, outside the drawing that asks: the engine drops
 * a drawing when its input changes (a tool group finishing, a resize), and that
 * aborts any process the drawing started. Once made, the rows that asked are
 * drawn again. A result `isFailed` calls a failure is tried again RETRY_MS
 * later, up to MAX_RETRIES times.
 */
function made<T>($: EngineInterface, at: Place, key: string, make: () => Promise<T>, isFailed: (value: T) => boolean): T | undefined {
  if (madeValues.has(key)) {
    return held(key) as T
  }
  const asked = work.get(key)
  if (asked !== undefined) {
    asked.sites.add(at.site)
    asked.isOnScreen = at.isOnScreen
    return undefined
  }
  const sites = new Set([at.site])
  const run = async (): Promise<void> => {
    try {
      const value = await make()
      keep(key, value)
      if (isFailed(value)) {
        retryLater($, key, sites)
      } else {
        retries.delete(key)
      }
    } catch (error) {
      trace($, `${key}: ${String(error)}`)
    } finally {
      work.delete(key)
      void redraw($, sites)
    }
  }
  work.set(key, { sites, isOnScreen: at.isOnScreen, isRunning: false, run })
  $.clock.after(0, startWork)

  return undefined
}

/** Starts what there is room for, the rows on screen first. */
function startWork(): void {
  for (;;) {
    const all = [...work.values()]
    const running = all.filter(one => one.isRunning).length
    const next =
      (running < MAX_RUNNING ? all.find(one => !one.isRunning && one.isOnScreen) : undefined) ??
      (running < MAX_RUNNING_UNSEEN ? all.find(one => !one.isRunning) : undefined)
    if (next === undefined) {
      return
    }
    next.isRunning = true
    void next.run().finally(startWork)
  }
}

/** The made value under `key`, now the last to be let go of. */
function held(key: string): unknown {
  const value = madeValues.get(key)
  if (value !== undefined) {
    madeValues.delete(key)
    madeValues.set(key, value)
  }

  return value
}

/** Keeps a made value, letting go of the longest unused past MADE_CHARACTERS. */
function keep(key: string, value: unknown): void {
  forget(key)
  madeValues.set(key, value)
  madeCharacters += charactersIn(value)
  for (const oldest of madeValues.keys()) {
    if (madeCharacters <= MADE_CHARACTERS || oldest === key) {
      break
    }
    forget(oldest)
  }
}

function forget(key: string): void {
  madeCharacters -= charactersIn(madeValues.get(key))
  madeValues.delete(key)
}

/** The base64 a made value holds: a string, a picture, or a row's pictures. */
function charactersIn(value: unknown): number {
  if (typeof value === 'string') {
    return value.length
  }
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, one) => sum + charactersIn(one), 0)
  }

  return value !== null && typeof value === 'object' && 'data' in value ? charactersIn(value.data) : 0
}

/** Forgets a failed result a while later, so a drawing after that makes it again. */
function retryLater($: EngineInterface, key: string, sites: ReadonlySet<string>): void {
  const tried = retries.get(key) ?? 0
  if (tried >= MAX_RETRIES) {
    return
  }
  retries.set(key, tried + 1)
  $.clock.after(RETRY_MS, () => {
    forget(key)
    void redraw($, sites)
  })
}

/**
 * The picture CONVERT makes, as base64; null when it is more than a process
 * answers (4 MiB), so a caller can ask for a smaller one.
 */
async function convert($: EngineInterface, data: string, args: readonly string[]): Promise<string | null> {
  const sh = await shellFor($)
  const { exitCode, stdout, stderr, isStdoutTruncated } = await $.process
    .run([sh, '-c', CONVERT, 'term-images', ...args], { stdin: data, timeoutMs: 20_000 })
    .catch((error: unknown) => {
      throw new Error(`${sh}: ${briefly(error)}`)
    })
  if (exitCode !== 0) {
    throw new Error(`${sh}: ${stderr.trim().slice(0, 200) || `exit ${exitCode}`}`)
  }

  return isStdoutTruncated ? null : stdout.trim()
}

/**
 * The POSIX shell the scripts run in: /bin/sh, and on Windows Git for Windows'
 * bash, which Claude Code needs there. Only a sure answer is kept; a guess is
 * made again next time.
 */
function shellFor($: EngineInterface): Promise<string> {
  shell ??= findShell($).then(found => {
    if (!found.isSure) {
      shell = undefined
    }
    return found.path
  })

  return shell
}

async function findShell($: EngineInterface): Promise<{ path: string; isSure: boolean }> {
  const info = await $.session.info().catch(() => undefined)
  if (info?.platform !== 'windows') {
    return { path: '/bin/sh', isSure: info !== undefined }
  }
  const programFiles = (await $.env.get('ProgramFiles')) ?? 'C:\\Program Files'
  const candidates = [await $.env.get('CLAUDE_CODE_GIT_BASH_PATH'), `${programFiles}\\Git\\bin\\bash.exe`]
  for (const one of candidates) {
    if (one !== undefined && one !== '' && (await $.fs.exists(one).catch(() => false))) {
      trace($, `shell: ${one}`)
      return { path: one, isSure: true }
    }
  }
  trace($, 'shell: no Git Bash found, trying bash on PATH')

  return { path: 'bash', isSure: false }
}


function cached<T>(table: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
  const held = table.get(key)
  if (held !== undefined) {
    return held
  }
  const made = make()
  table.set(key, made)
  for (const oldest of table.keys()) {
    if (table.size <= CACHE_ENTRIES) {
      break
    }
    table.delete(oldest)
  }

  return made
}

// Once the drawing has had time to mount, swaps the Image to the same source:
// the answer says whether it is mounted and drawn as a picture, or why not.
function probe(
  $: EngineInterface,
  site: string,
  key: string,
  source: ImageSource,
  box: Box,
  viewport: RenderViewport | undefined,
): void {
  const at = `${site} ${key}`
  if (probed.has(at)) {
    return
  }
  probed.add(at)
  const where = `${box.columns}x${box.rows} cells, viewport ${viewport?.columns ?? '?'} cols, fullscreen ${String(viewport?.isFullscreen)}`
  const attempt = (waits: readonly number[]): void => {
    $.clock.after(waits[0] ?? 800, () => {
      void $.ui
        .blit({ requestId: site, key, source })
        .then(
          async result => {
            // A drawing that awaits a conversion mounts late, and the terminal is
            // asked whether it reads files on first use: ask again.
            const isUnsettled =
              result.deny?.startsWith('no Image of its own is mounted') === true ||
              result.deny?.startsWith('the terminal has not yet said') === true
            if (isUnsettled && waits.length > 1) {
              attempt(waits.slice(1))
              return
            }
            trace($, `probe ${at} (${where}): ${result.deny ?? 'drawn as a picture'}`)
            const reason = result.deny
            if (reason?.includes('cannot read files on this machine') === true) {
              await update($, fileless, () => reason)
            } else if (reason !== undefined && (reason.startsWith('the Image draws its alt here') || result.fix === 'tmux-passthrough')) {
              await update($, imageless, () => (result.fix === 'tmux-passthrough' && !/tmux/i.test(reason) ? `tmux: ${reason}` : reason))
            }
          },
          (error: unknown) => trace($, `probe ${at}: ${String(error)}`),
        )
    })
  }
  attempt([800, 2000, 4000])
}

/** A line for the debug log (`claude --debug`), once per load. */
function traceOnce($: EngineInterface, line: string): void {
  if (!traced.has(line)) {
    trace($, line)
  }
}

function trace($: EngineInterface, line: string): void {
  traced.add(line)
  $.ui.log(`term-images: ${line}`, { to: 'debug' })
}

function positive(value: unknown, fallback: number): number {
  return typeof value === 'number' && value >= 1 ? Math.floor(value) : fallback
}
