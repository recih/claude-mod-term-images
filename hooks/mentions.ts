// Pure helpers: the image files a reply's text names, where each one is, and
// a file's name as a caption shows it.

import type { TermImagesFormat } from '../types'

export type Mention = { path: string; format: TermImagesFormat }

const FORMAT_OF: Record<string, TermImagesFormat> = { png: 'png', jpg: 'jpg', jpeg: 'jpg', gif: 'gif', webp: 'webp' }
const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i

/**
 * A code span (`a cat.png`, spaces and all), or a run of characters a path
 * has: up to whitespace, quotes, brackets (a markdown link's target stands
 * alone) and CJK punctuation, which text puts right after a path.
 */
const CANDIDATE = /`([^`\n]+)`|([^\s`'"()<>[\]{}|*,;，。；：、！？（）「」『』《》【】]+)/g

/** Every image file the text names, in order, once each, as written. */
export function imageMentions(text: string): Mention[] {
  const seen = new Set<string>()
  const found: Mention[] = []
  for (const match of text.matchAll(CANDIDATE)) {
    const path = asPath(match[1] ?? match[2] ?? '')
    const extension = path === undefined ? undefined : IMAGE_FILE.exec(path)?.[1]?.toLowerCase()
    if (path === undefined || extension === undefined || seen.has(path)) {
      continue
    }
    seen.add(path)
    found.push({ path, format: FORMAT_OF[extension] ?? 'png' })
  }

  return found
}

/** The candidate as a path: a file URL's own path; undefined for another URL. */
function asPath(candidate: string): string | undefined {
  // A sentence's end, or a path followed by `:` as in "see out/a.png:".
  let path = candidate.trim().replace(/[.:!?]+$/, '')
  if (/^file:\/\//i.test(path)) {
    try {
      path = decodeURI(path.replace(/^file:\/\//i, '')).replace(/^\/([A-Za-z]:)/, '$1')
    } catch {
      return undefined
    }
  } else if (path.includes('://')) {
    return undefined
  }

  return path === '' ? undefined : path
}

/**
 * Where a mention is: an absolute path as it is, `~` under the home folder,
 * Git Bash's `/c/...` on Windows as `C:/...`, anything else under the
 * session's folder.
 */
export function resolveMention(path: string, place: { cwd: string; home?: string; isWindows: boolean }): string {
  let resolved = path
  if (place.home !== undefined && (resolved === '~' || /^~[\\/]/.test(resolved))) {
    resolved = `${place.home.replace(/[\\/]+$/, '')}${resolved.slice(1)}`
  }
  if (place.isWindows) {
    resolved = resolved.replace(/^\/([A-Za-z])(?=\/)/, (_, drive: string) => `${drive.toUpperCase()}:`)
  }
  if (/^([A-Za-z]:)?[\\/]/.test(resolved)) {
    return resolved
  }

  return `${place.cwd.replace(/[\\/]+$/, '')}/${resolved.replace(/^\.[\\/]/, '')}`
}

/** The last part of a path, either slash. */
export function fileName(path: string): string {
  return path.split(/[\\/]/).filter(part => part !== '').pop() ?? path
}

/** The columns a terminal gives the text: two for each wide (CJK, emoji) character. */
export function textWidth(text: string): number {
  let width = 0
  for (const char of text) {
    width += isWide(char.codePointAt(0) ?? 0) ? 2 : 1
  }

  return width
}

/**
 * The name in at most `columns` columns: its middle cut for `…`, its start
 * and its extension kept, so `_pec_fringe_geom.png` in 16 becomes `_pec_fri…eom.png`.
 */
export function shortened(name: string, columns: number): string {
  if (textWidth(name) <= columns) {
    return name
  }
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 && name.length - dot <= 6 ? name.slice(dot) : ''
  const stem = [...name.slice(0, name.length - extension.length)]
  const room = columns - textWidth(extension) - 1
  if (room < 2) {
    return `${takeWidth(stem, Math.max(1, columns - 1))}…`
  }
  const tailRoom = Math.floor(room / 3)
  const head = takeWidth(stem, room - tailRoom)
  const tail = [...takeWidth([...stem].reverse(), tailRoom)].reverse().join('')

  return `${head}…${tail}${extension}`
}

/** The leading characters that fit in `columns` columns. */
function takeWidth(chars: readonly string[], columns: number): string {
  let width = 0
  let taken = ''
  for (const char of chars) {
    const one = textWidth(char)
    if (width + one > columns) {
      break
    }
    width += one
    taken += char
  }

  return taken
}

function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  )
}
