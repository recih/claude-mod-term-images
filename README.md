# term-images

[English](README.md) | [简体中文](README.zh-CN.md)

A [Claude Code](https://claude.com/claude-code) mod that shows a session's images right in the terminal:

- **Pasted images, before you send them**: each `[Image #N]` in the prompt box gets a thumbnail tile above the prompt.
- **Images in the transcript**: sent pastes under their prompt row, and image results from `Read` and MCP tools under their tool row (folded `Read` groups too).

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

### Expand and open

Under each picture in the transcript are two links:

- **expand** draws it at the terminal's width, in place; **collapse** takes it back. A picture already drawn at its own size has no expand link, and in the ctrl+o transcript pictures are drawn large anyway.
- **open** opens it in your system's image viewer: the file a `Read` read, or else a copy of the picture saved to the temp folder.

A plain click works in Claude Code's fullscreen mode, which reports clicks. Outside it only a `Read`'s **open** link is shown, which a ctrl+click (cmd+click on macOS) lets the terminal open itself; use ctrl+o to see pictures large.

The `icons` setting picks the links' icons: `unicode` (`expand ↕ · open ↗`, in most fonts), `nerd-font` (Material Design icons from a [Nerd Font](https://www.nerdfonts.com/)) or `none`.

### Settings

Set these in the plugin's options (`/plugin` → term-images):

| Option       | Default | Meaning                                    |
| ------------ | ------- | ------------------------------------------ |
| `mode`       | `auto`  | `auto`, `image`, `blocks` or `off`         |
| `maxRows`    | `16`    | The tallest an inline image is drawn, in terminal rows |
| `maxColumns` | `64`    | The widest an inline image is drawn, in terminal columns |
| `icons`      | `unicode` | Link icons: `unicode`, `nerd-font` or `none` |

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Acknowledgements

The layout of the draft tiles above the prompt follows `fitRow` from [claude-image-view](https://github.com/jarrodwatts/claude-image-view).

## License

[MIT](LICENSE)
