// Pure helpers: image sizes, box fitting, and BMP pixels to Raster cells.

/** How much taller a terminal cell is than it is wide. */
export const CELL_ASPECT = 2.1
/** Source pixels per column before an image stops growing. */
const PIXELS_PER_COLUMN = 10
/** ▀: the foreground paints the top pixel, the background the bottom one. */
const HALF_BLOCK = 0x2580
/** The terminal's own colour, in a Raster cell. */
export const DEFAULT_COLOR = 0x01000000

export type Size = { width: number; height: number }
export type Box = { columns: number; rows: number }

// The environment has these (TC39 base64); TypeScript's es2023 lib does not.
type Base64Bytes = { fromBase64: (base64: string) => Uint8Array }
type Base64Text = { toBase64: () => string }

export function fromBase64(base64: string): Uint8Array {
  return (Uint8Array as unknown as Base64Bytes).fromBase64(base64)
}

export function toBase64(bytes: Uint8Array): string {
  return (bytes as unknown as Base64Text).toBase64()
}

/** The bytes a base64 string decodes to, near enough. */
export function decodedSize(base64: string): number {
  return Math.floor((base64.length * 3) / 4)
}

/** A PNG's pixel size from its IHDR chunk, or null when it is not a PNG. */
export function pngSize(base64: string): Size | null {
  if (!base64.startsWith('iVBORw0KGgo')) {
    return null
  }
  const head = fromBase64(base64.slice(0, 32))
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)

  return width > 0 && height > 0 ? { width, height } : null
}

/** Whether base64 starts as a PNG, JPEG, GIF or WebP does. */
export function isImageData(base64: string): boolean {
  return /^(?:iVBORw0KGgo|\/9j\/|R0lGOD|UklGR)/.test(base64)
}

/** The box of cells a picture of `size` fills, its aspect kept, within the limits. */
export function fit(size: Size, maxColumns: number, maxRows: number): Box {
  const ratio = size.height / size.width
  let columns = Math.min(maxColumns, Math.ceil(size.width / PIXELS_PER_COLUMN))
  let rows = Math.round((columns * ratio) / CELL_ASPECT)
  if (rows > maxRows) {
    rows = maxRows
    columns = Math.round((rows * CELL_ASPECT) / ratio)
  }

  return {
    columns: clamp(columns, 1, Math.min(255, maxColumns)),
    rows: clamp(rows, 1, Math.min(255, maxRows)),
  }
}

function clamp(n: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, n))
}

type Bitmap = { width: number; height: number; pixel: (x: number, y: number) => number }

/** Reads an uncompressed 24- or 32-bit BMP (what sips and ImageMagick write). */
export function parseBmp(bytes: Uint8Array): Bitmap {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint16(0, true) !== 0x4d42) {
    throw new Error('not a BMP')
  }
  const offset = view.getUint32(10, true)
  const headerSize = view.getUint32(14, true)
  const width = view.getInt32(18, true)
  const rawHeight = view.getInt32(22, true)
  const bits = view.getUint16(28, true)
  const compression = view.getUint32(30, true)
  if (bits !== 24 && bits !== 32) {
    throw new Error(`a ${bits}-bit BMP`)
  }
  if (compression !== 0 && compression !== 3 && compression !== 6) {
    throw new Error(`BMP compression ${compression}`)
  }

  const height = Math.abs(rawHeight)
  const isTopDown = rawHeight < 0
  const stride = Math.floor((bits * width + 31) / 32) * 4
  const hasMasks = compression === 3 || compression === 6
  const red = channel(hasMasks ? view.getUint32(54, true) : 0x00ff0000)
  const green = channel(hasMasks ? view.getUint32(58, true) : 0x0000ff00)
  const blue = channel(hasMasks ? view.getUint32(62, true) : 0x000000ff)
  const hasAlphaMask = bits === 32 && (compression === 6 || (hasMasks && headerSize >= 56))
  const alpha = channel(hasAlphaMask ? view.getUint32(66, true) : 0)

  const pixel = (x: number, y: number): number => {
    const row = isTopDown ? y : height - 1 - y
    const at = offset + row * stride + x * (bits / 8)
    if (bits === 24) {
      return ((bytes[at + 2] ?? 0) << 16) | ((bytes[at + 1] ?? 0) << 8) | (bytes[at] ?? 0)
    }
    const word = view.getUint32(at, true)
    if (alpha.mask !== 0 && alpha.read(word) < 128) {
      return DEFAULT_COLOR
    }

    return (red.read(word) << 16) | (green.read(word) << 8) | blue.read(word)
  }

  return { width, height, pixel }
}

function channel(mask: number) {
  const unsigned = mask >>> 0
  let shift = 0
  while (shift < 32 && ((unsigned >>> shift) & 1) === 0) {
    shift += 1
  }
  const top = shift < 32 ? (unsigned >>> shift) : 0
  const max = top

  return {
    mask: unsigned,
    read: (word: number): number => {
      if (max === 0) {
        return 0
      }
      const value = ((word & unsigned) >>> shift) >>> 0

      return max === 255 ? value : Math.round((value * 255) / max)
    },
  }
}

/**
 * Raster cells for a bitmap of `columns` by `rows * 2` pixels: each cell a
 * half block, its top pixel the foreground and its bottom one the background.
 */
export function toCells(bitmap: Bitmap, box: Box): string {
  const words = new Uint32Array(box.columns * box.rows * 3)
  const lastX = bitmap.width - 1
  const lastY = bitmap.height - 1
  for (let y = 0; y < box.rows; y += 1) {
    for (let x = 0; x < box.columns; x += 1) {
      const column = Math.min(x, lastX)
      const top = bitmap.pixel(column, Math.min(y * 2, lastY))
      const bottom = bitmap.pixel(column, Math.min(y * 2 + 1, lastY))
      const at = (y * box.columns + x) * 3
      const isEmpty = top === DEFAULT_COLOR && bottom === DEFAULT_COLOR
      words[at] = isEmpty ? 0x20 : HALF_BLOCK
      words[at + 1] = top
      words[at + 2] = bottom
    }
  }

  return toBase64(new Uint8Array(words.buffer))
}

/** The distinct `[Image #N]` numbers a draft holds, in the order they first appear. */
export function imageNumbers(draft: string): number[] {
  return [...new Set([...draft.matchAll(/\[Image #(\d+)\]/g)].map(match => Number(match[1])))]
}

/** A PNG's, GIF's, WebP's or JPEG's pixel size from its header, or null. */
export function imageSize(bytes: Uint8Array): Size | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const at = (i: number): number => bytes[i] ?? 0
  const ascii = (from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to))
  const sized = (width: number, height: number): Size | null =>
    width > 0 && height > 0 ? { width, height } : null

  if (bytes.length >= 24 && ascii(1, 4) === 'PNG') {
    return sized(view.getUint32(16), view.getUint32(20))
  }
  if (bytes.length >= 10 && ascii(0, 4) === 'GIF8') {
    return sized(view.getUint16(6, true), view.getUint16(8, true))
  }
  if (bytes.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    const chunk = ascii(12, 16)
    if (chunk === 'VP8 ') {
      return sized(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff)
    }
    if (chunk === 'VP8L') {
      return sized(
        1 + (((at(22) & 0x3f) << 8) | at(21)),
        1 + (((at(24) & 0x0f) << 10) | (at(23) << 2) | ((at(22) & 0xc0) >> 6)),
      )
    }
    if (chunk === 'VP8X') {
      return sized(1 + (at(24) | (at(25) << 8) | (at(26) << 16)), 1 + (at(27) | (at(28) << 8) | (at(29) << 16)))
    }
    return null
  }
  if (at(0) === 0xff && at(1) === 0xd8) {
    // The first frame header (SOFn) holds the size; every other segment is skipped by its length.
    let i = 2
    while (i + 9 < bytes.length) {
      const marker = at(i + 1)
      if (at(i) !== 0xff || marker === 0xff) {
        i += 1
      } else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        i += 2
      } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return sized(view.getUint16(i + 7), view.getUint16(i + 5))
      } else {
        i += 2 + view.getUint16(i + 2)
      }
    }
  }

  return null
}

// A row of draft tiles above the prompt, after claude-image-view's fitRow
// (github.com/jarrodwatts/claude-image-view): each a bordered picture over its
// number, all on one row that shows whole.
const TILE_ROWS = 8
const TILE_MAX_COLUMNS = 32
const TILE_MIN_COLUMNS = 4
/** A tile's border on each side, and its number under the picture. */
const TILE_CHROME = { rows: 3, columns: 2 }
const TILE_GAP = 1
/** The shape a tile takes for a picture of unknown size. */
const UNKNOWN_SIZE: Size = { width: 16, height: 10 }

/** A picture box at most `tileRows` tall that keeps the picture's shape. */
export function tileBox(size: Size | null, tileRows: number): Box {
  const { width, height } = size ?? UNKNOWN_SIZE
  let rows = tileRows
  let columns = Math.round((rows * CELL_ASPECT * width) / height)
  if (columns > TILE_MAX_COLUMNS) {
    columns = TILE_MAX_COLUMNS
    rows = Math.round((columns * height) / (CELL_ASPECT * width))
  }

  return { columns: clamp(columns, TILE_MIN_COLUMNS, TILE_MAX_COLUMNS), rows: clamp(rows, 1, tileRows) }
}

/** Picture boxes for one row of tiles: as tall as `maxRows` allows, as narrow as `bodyColumns` needs. */
export function fitTiles(sizes: readonly (Size | null)[], maxRows: number, bodyColumns: number): Box[] {
  const tallest = clamp(maxRows - TILE_CHROME.rows, 1, TILE_ROWS)
  for (let rows = tallest; rows > 1; rows -= 1) {
    const boxes = sizes.map(size => tileBox(size, rows))
    const width =
      boxes.reduce((sum, box) => sum + box.columns + TILE_CHROME.columns, 0) +
      TILE_GAP * Math.max(0, boxes.length - 1)
    if (width <= bodyColumns) {
      return boxes
    }
  }

  return sizes.map(size => tileBox(size, 1))
}
