/** One image block as the conversation holds it: its MIME type and base64 bytes. */
export type TermImagesPicture = { mediaType: string; data: string }

/** The formats Claude Code caches a pasted image in, by file extension. */
export type TermImagesFormat = 'png' | 'jpg' | 'gif' | 'webp'

/**
 * An image in the prompt box's draft, by the number of its `[Image #N]` tag:
 * Claude Code's cached file of it, or null while it cannot be found.
 */
export type TermImagesDraft = {
  n: number
  path: string | null
  format: TermImagesFormat | null
  /** Its pixel size; null when unknown (a file past 4 MiB), so the tile takes a default shape. */
  size: { width: number; height: number } | null
}

/** A session override of the configured mode; null keeps the configured one. */
export type TermImagesMode = 'auto' | 'image' | 'blocks' | 'off'

declare module 'claude-code' {
  interface PluginState {
    'term-images': {
      /** The images a user row carried, by the row's uuid. */
      prompt: StateFamily<TermImagesPicture[]>
      mode: TermImagesMode | null
      /** Why the engine draws an Image's alt in this terminal; null until it says so. */
      imageless: string | null
      /** Why this terminal cannot read an Image's file; null until the engine says so. */
      fileless: string | null
      /** The images in the prompt box's draft, shown above it until it is sent. */
      drafts: TermImagesDraft[]
      /** Counted up to draw one row again, by the row's id: a picture of its was converted, or its file changed. */
      redraws: StateFamily<number>
      /** The pictures drawn large in place, by id, their `expand` link pressed. */
      expanded: string[]
    }
  }
}
