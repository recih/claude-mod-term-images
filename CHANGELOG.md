# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.1] - 2026-12-29

### Fixed

- A session with many pictures was slow, scrolling above all. Past 128 converted pictures the oldest were forgotten, and scrolling converted them again, each in a shell of its own; now they are kept up to 1 GiB, the longest unused going first. A picture that was converted, or whose file changed, drew every row of the transcript again; now it draws its own row alone. At most four conversions run at once, those of the rows on screen first, where opening a long session started them all together.
- A `Read` group growing call by call converted its pictures again for each one that joined, as their share of what one drawing may carry shrank. A copy already made is now drawn while it fits.
- Pictures Claude Code hands over without their bytes, seen in a long session's ctrl+o transcript, showed "could not be drawn: ... no decode delegate". They are now looked up in the session's transcript; one that is not there says "its data is no image" and is not tried again. The debug log (`claude --debug`) has what came in the bytes' place.
- Pictures sharing one row were shrunk further than needed: what a drawing may carry, 2 MiB of decoded bytes, was counted in base64 characters. Each now has a third more.

## [0.3.0] - 2026-12-23

### Added

- A refresh link after a caption, `cat.png ↗ ↕ ↻`, on a picture under a reply whose file has changed since: it shows that the picture is the old one, and a click draws the file as it is now in its place, in that reply alone. Outside fullscreen, which reports no clicks, a mark (`≠`) stands there instead. With `icons` `nerd-font` they are refresh and history icons, with `none` the words `refresh` and `outdated`. A file written again with the same bytes gets neither.

### Fixed

- An image file written again at the same path still showed its first picture in the replies that named it afterwards. Each reply now draws the file as it was when the reply was first drawn: later replies show the new picture, earlier ones keep theirs. A file written after the reply is drawn however late it comes, and a deleted one keeps its picture.

## [0.2.1] - 2026-12-21

### Fixed

- Detailed JPEG, GIF and WebP images showed "could not be drawn: ... exit 0": as a PNG at their own size they were more than a process answers (4 MiB of base64), and the conversion stopped there. It now goes on to the smaller sizes.

## [0.2.0] - 2026-11-30

### Added

- A plugin icon (`.claude-plugin/icon.png`).
- A caption under each picture in the transcript, `cat.png ↗ ↕`: the file's name (a `Read`'s, or one a reply named, cut in the middle to the picture's width) and `↗`, one link, open it in the system's image viewer (`explorer.exe`, `open` or `xdg-open`), or a copy saved to the temp folder for a picture with no file. `↕` draws the picture at the terminal's width in place and takes it back; a picture already at its own size has none, and the ctrl+o transcript draws pictures large anyway. Outside fullscreen, which reports no clicks, only a file's name and `↗` stay, for a ctrl+click.
- A sent paste's caption names its tag, `Image #2 ↗ ↕`, where it had the icons alone.
- `icons` option for those links: `unicode` (`↕`, `↗`; the default), `nerd-font` (Material Design icons from a Nerd Font) or `none` (words: `cat.png · expand`, the name alone opening it).
- Image files named in Claude's replies (`out/cat.png`, a path in backticks, a markdown link's target, a `file://` URL) are drawn under the reply when they are on disk, relative paths from the session's folder; at most six, the rest counted. A file over 4 MiB (more than a mod reads at once) is shrunk from the file first, to 800 px. The `assistantImages` option turns it off.
- A demo video in the README; `promo/` holds its source, an HTML animation `promo/render.sh` renders to MP4.
- `scripts/e2e.sh`: an end-to-end check in a real Claude Code session (on haiku; `MODEL` picks another) through herdr-core's `hc`, over images `scripts/test-images.sh` makes with ImageMagick, one per case the mod draws differently.

### Changed

- `maxRows` defaults to 8 rows, not 16: pictures in the transcript take half the height. A caption's file name keeps at least 16 columns, past a narrow picture's width.
- `auto` also tries pictures in iTerm2, inside tmux and wherever `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` is set, not only in kitty and Ghostty, and turns to colour cells once Claude Code says it draws none there; inside GNU screen it draws colour cells. In iTerm2 and tmux, which draw no file source, pasted PNGs are sent as bytes. `/term-images status` says how to let tmux pass pictures through, and the README lists what each terminal draws.
- Several images under one transcript row (a folded `Read` group, a prompt with more than one paste) sit side by side and wrap at the terminal's width, instead of one per line.
- "could not be drawn" says why (the shell and its error), so a failure can be told apart without `claude --debug`.

### Fixed

- Pasted images showed "no preview" on Windows: Claude Code's image cache is now found under `%TEMP%\claude` as well as `/tmp/claude-<uid>`.
- Sent pastes stayed blank when another mod ahead did not pass `session.append` on: the row is drawn from the files it was sent from, and a transcript lookup that finds nothing is tried again on the next drawing.
- JPEG, GIF and WebP images, and every image in block mode, showed "could not be drawn" on Windows, where there is no `/bin/sh`: the conversion and transcript scripts now run in Git for Windows' bash (`CLAUDE_CODE_GIT_BASH_PATH`, else the default install), with paths a native `magick.exe` opens.
- Converted images (JPEG, WebP, GIF, PNGs over 2 MiB, block mode) often showed "could not be drawn: ... aborted": the engine drops a drawing when its input changes (a `Read` group finishing), which aborted the conversion it had started, and the failure was kept. Conversions and the transcript lookup now run from a timer outside the drawing and draw the rows again when done; until then a picture keeps its place with `…`.
- A `Read` group unfolded in place (a click on it in fullscreen) drew none of its pictures: its rows draw their results inline, with no `ToolResult`. The pictures now go under those rows; a standalone row (the ctrl+o transcript) still leaves them to its `ToolResult`.
- A failed conversion stayed failed for the rest of the session: it is now tried again 5 seconds later, up to 3 times, and a shell found only by a guess is looked for again.
- The draft tests now pass on Windows, where the engine hands `$.fs` paths on in native form.

## [0.1.0] - 2026-11-26

### Added

- Thumbnail tiles above the prompt for pasted `[Image #N]` images before sending.
- Inline images in the transcript: sent pastes, `Read` results (including folded groups) and MCP tool results.
- Kitty graphics in Ghostty and kitty, half-block colour cells elsewhere.
- `/term-images` command to switch mode per session (`on`, `off`, `auto`, `image`, `blocks`, `status`).
- `mode`, `maxRows` and `maxColumns` options.
