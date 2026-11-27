# term-images

[English](README.md) | [简体中文](README.zh-CN.md)

A [Claude Code](https://claude.com/claude-code) mod that shows a session's images right in the terminal:

- **Pasted images, before you send them**: each `[Image #N]` in the prompt box gets a thumbnail tile above the prompt.
- **Images in the transcript**: sent pastes under their prompt row, and image results from `Read` and MCP tools under their tool row (folded `Read` groups too).
- **Image files named in Claude's replies**: a path such as `out/cat.png` in a reply's text, when the file is on disk, is drawn under the reply.

## How it draws

| Mode     | What you get                                                         |
| -------- | -------------------------------------------------------------------- |
| `auto`   | Kitty graphics in Ghostty or kitty, half-block colour cells elsewhere (default) |
| `image`  | Always kitty graphics                                                 |
| `blocks` | Always half-block (`▀`) colour cells: works in any truecolour terminal |
| `off`    | Draws nothing                                                         |

If Claude Code decides your terminal can't show kitty images, `auto` falls back to blocks. Starting Claude Code with `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` makes it draw them anyway.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install term-images --marketplace recih/claude-mod-term-images
```

Answer `y` to add the marketplace, then pick a scope.

From a shell:

```sh
claude plugin install term-images --marketplace recih/claude-mod-term-images
```

### Requirements

- Claude Code with mod (hooks module) support.
- To convert images (JPEG/GIF/WebP to PNG, and to pixels for block mode): `sips` (built into macOS) or [ImageMagick](https://imagemagick.org/) (`magick`) on `PATH`.

## Usage

The `/term-images` command switches the mode for the current session:

```
/term-images            # show the current mode
/term-images status     # same
/term-images on         # auto
/term-images off
/term-images image
/term-images blocks
```

### Image files named in replies

A path in a reply ending in `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp` (bare, in backticks for one with spaces, a markdown link's target or a `file://` URL) is looked for on disk, from the session's folder when it is relative, and the files found are drawn under the reply, at most six; the rest are counted. A file over 4 MiB is shrunk to 800 px first (with `sips` or ImageMagick), so expanded it is less sharp. A file a command writes a moment after the reply is looked for again a few times. Turn it off with the `assistantImages` setting.

### Expand and open

Under each picture in the transcript is a caption, `cat.png ↗ ↕`:

- **cat.png ↗**, one link, opens it in your system's image viewer: its file (a `Read`'s, or one a reply named), or else a copy saved to the temp folder. A long name is cut in the middle to the picture's width; a picture with no file (a paste, an MCP result) has the ↗ alone.
- **↕** draws it at the terminal's width, in place, and takes it back. A picture already drawn at its own size has none, and in the ctrl+o transcript pictures are drawn large anyway.

A plain click works in Claude Code's fullscreen mode, which reports clicks. Outside it only a file's name and ↗ are shown, which a ctrl+click (cmd+click on macOS) lets the terminal open itself; use ctrl+o to see pictures large.

The `icons` setting picks the icons: `unicode` (`↕`, `↗`, in most fonts), `nerd-font` (Material Design icons from a [Nerd Font](https://www.nerdfonts.com/)) or `none` (words, the name alone opening it: `cat.png · expand`).

### Settings

Set these in the plugin's options (`/plugin` → term-images):

| Option       | Default | Meaning                                    |
| ------------ | ------- | ------------------------------------------ |
| `mode`       | `auto`  | `auto`, `image`, `blocks` or `off`         |
| `maxRows`    | `8`     | The tallest an inline image is drawn, in terminal rows |
| `maxColumns` | `64`    | The widest an inline image is drawn, in terminal columns |
| `icons`      | `unicode` | Link icons: `unicode`, `nerd-font` or `none` |
| `assistantImages` | `true` | Draw the image files Claude's replies name |

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Acknowledgements

The layout of the draft tiles above the prompt follows `fitRow` from [claude-image-view](https://github.com/jarrodwatts/claude-image-view).

## License

[MIT](LICENSE)
