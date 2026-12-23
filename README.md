<div align="center">

<img src=".claude-plugin/icon.png" width="140" alt="term-images">

# term-images

**Images, right in your Claude Code terminal.**

[![Claude Code mod](https://img.shields.io/badge/Claude_Code-mod-d97757)](https://claude.com/claude-code)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

English · [简体中文](README.zh-CN.md)

</div>

https://github.com/user-attachments/assets/e658140f-b063-41d9-80b2-7dfc3db6caad

## Features

A [Claude Code](https://claude.com/claude-code) mod that shows a session's images right in the terminal:

- 📋 **Pasted images, before you send them**: each `[Image #N]` in the prompt box gets a thumbnail tile above the prompt.
- 💬 **Images in the transcript**: sent pastes under their prompt row, and image results from `Read` and MCP tools under their tool row (folded `Read` groups too).
- 📎 **Image files named in Claude's replies**: a path such as `out/cat.png` in a reply's text, when the file is on disk, is drawn under the reply.
- 🔍 **Expand and open**: a click draws a picture at the terminal's width, or opens it in your image viewer.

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

### Update

Claude Code installs a new version when this marketplace offers one. Auto-update is off for marketplaces other than Anthropic's, so update by hand:

```sh
claude plugin update term-images@claude-mod-term-images
```

or turn auto-update on, so Claude Code updates it in the background after it starts: add this to `~/.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "claude-mod-term-images": {
      "source": { "source": "github", "repo": "recih/claude-mod-term-images" },
      "autoUpdate": true
    }
  }
}
```

The new version loads in your next session, or after `/reload-plugins`.

## Terminals

Claude Code draws the pictures itself, and only in some terminals. Everywhere else this mod draws half-block (`▀`) colour cells.

| Terminal | What you get |
| -------- | ------------ |
| <img src="https://raw.githubusercontent.com/ghostty-org/ghostty/4344d66ff2b8c9d865bc648d5ae4f96abed3757a/images/icons/icon_128@2x.png" width="20" height="20" alt="" align="absmiddle"> [Ghostty](https://ghostty.org/) | Pictures |
| <img src="https://raw.githubusercontent.com/kovidgoyal/kitty/3ad61c0e53da81d798fc910e3c74b885cf190ac2/logo/kitty.svg" width="20" height="20" alt="" align="absmiddle"> [kitty](https://sw.kovidgoyal.net/kitty/) | Pictures |
| <img src="https://raw.githubusercontent.com/herdrdev/herdr/e8d7d9705a7a2c89cef4dd42079379f05685af87/assets/logo.png" width="20" height="20" alt="" align="absmiddle"> [herdr desktop](https://herdr.dev/) | Pictures (it is built on Ghostty) |
| <img src="https://raw.githubusercontent.com/gnachman/iTerm2/d47d14052426f7a54fb5c159519f18a9ab1cf8b9/images/AppIcon.png" width="20" height="20" alt="" align="absmiddle"> [iTerm2](https://iterm2.com/) 3.5 and later | Pictures in Claude Code's fullscreen mode (`/tui fullscreen`) only |
| tmux 3.3 and later | Pictures with `set -g allow-passthrough on` and `set -g focus-events on`, in a terminal above that draws them |
| WezTerm, Konsole, [Rio](https://rioterm.com/) | Colour cells. They implement kitty graphics, but Claude Code draws pictures only where it knows Unicode placeholders work: see below |
| Windows Terminal, VS Code, Warp, Alacritty, GNU screen and others | Colour cells |

`auto` tries pictures in the terminals above, and turns to colour cells once Claude Code says it draws none there (iTerm2 outside fullscreen, tmux without passthrough); `/term-images status` says why.

> [!TIP]
> In a terminal that draws kitty graphics with Unicode placeholders but that Claude Code does not know, start Claude Code with `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` and it draws them (Rio needs its `kitty-unicode` protocol option; WezTerm's placeholders are [reported broken](https://github.com/wezterm/wezterm/issues/7807)). Don't set it inside GNU screen, tmux older than 3.3, a tmux popup, or tmux without `allow-passthrough`: there you get an empty box instead.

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

| Mode     | What you get                                                         |
| -------- | -------------------------------------------------------------------- |
| `auto`   | Pictures in the terminals above that draw them, half-block colour cells elsewhere (default) |
| `image`  | Always pictures (kitty graphics)                                      |
| `blocks` | Always half-block (`▀`) colour cells: works in any truecolour terminal |
| `off`    | Draws nothing                                                         |

### Image files named in replies

A path in a reply ending in `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp` (bare, in backticks for one with spaces, a markdown link's target or a `file://` URL) is looked for on disk, from the session's folder when it is relative, and the files found are drawn under the reply, at most six; the rest are counted. A file over 4 MiB is shrunk to 800 px first (with `sips` or ImageMagick), so expanded it is less sharp. Each reply keeps the picture the file had when the reply was first drawn: when the file is written again at the same path, later replies show the new picture and earlier ones keep theirs. That lasts as long as the Claude Code process: in a resumed session, earlier replies show the file as it is now. A file written after the reply appears once it is there. Turn it off with the `assistantImages` setting.

### Expand and open

Under each picture in the transcript is a caption, `cat.png ↗ ↕`:

- **cat.png ↗**, one link, opens it in your system's image viewer: its file (a `Read`'s, or one a reply named), or else a copy saved to the temp folder. A long name is cut in the middle to the picture's width; a picture with no file (a paste, an MCP result) has the ↗ alone.
- **↕** draws it at the terminal's width, in place, and takes it back. A picture already drawn at its own size has none, and in the ctrl+o transcript pictures are drawn large anyway.
- **↻** appears on a picture under a reply once its file has changed: the reply keeps the old picture, and a click draws the file as it is now in its place, in that reply alone. There is no way back to the old picture.

A plain click works in Claude Code's fullscreen mode, which reports clicks. Outside it only a file's name and ↗ are shown (and a plain `≠` in place of ↻), which a ctrl+click (cmd+click on macOS) lets the terminal open itself; use ctrl+o to see pictures large.

The `icons` setting picks the icons: `unicode` (`↕`, `↗`, `↻`, in most fonts), `nerd-font` (Material Design icons from a [Nerd Font](https://www.nerdfonts.com/)) or `none` (words, the name alone opening it: `cat.png · expand`).

### Settings

Set these in the plugin's options (`/plugin` → term-images):

| Option            | Default   | Meaning                                                  |
| ----------------- | --------- | -------------------------------------------------------- |
| `mode`            | `auto`    | `auto`, `image`, `blocks` or `off`                       |
| `maxRows`         | `8`       | The tallest an inline image is drawn, in terminal rows   |
| `maxColumns`      | `64`      | The widest an inline image is drawn, in terminal columns |
| `icons`           | `unicode` | Link icons: `unicode`, `nerd-font` or `none`             |
| `assistantImages` | `true`    | Draw the image files Claude's replies name               |

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Acknowledgements

The layout of the draft tiles above the prompt follows `fitRow` from [claude-image-view](https://github.com/jarrodwatts/claude-image-view).

## License

[MIT](LICENSE)
