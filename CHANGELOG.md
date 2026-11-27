# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- A plugin icon (`.claude-plugin/icon.png`).

### Fixed

- Pasted images showed "no preview" on Windows: Claude Code's image cache is now found under `%TEMP%\claude` as well as `/tmp/claude-<uid>`.
- Sent pastes stayed blank when another mod ahead did not pass `session.append` on: the row is drawn from the files it was sent from, and a transcript lookup that finds nothing is tried again on the next drawing.
- JPEG, GIF and WebP images, and every image in block mode, showed "could not be drawn" on Windows, where there is no `/bin/sh`: the conversion and transcript scripts now run in Git for Windows' bash (`CLAUDE_CODE_GIT_BASH_PATH`, else the default install), with paths a native `magick.exe` opens.
- The draft tests now pass on Windows, where the engine hands `$.fs` paths on in native form.

## [0.1.0] - 2026-11-26

### Added

- Thumbnail tiles above the prompt for pasted `[Image #N]` images before sending.
- Inline images in the transcript: sent pastes, `Read` results (including folded groups) and MCP tool results.
- Kitty graphics in Ghostty and kitty, half-block colour cells elsewhere.
- `/term-images` command to switch mode per session (`on`, `off`, `auto`, `image`, `blocks`, `status`).
- `mode`, `maxRows` and `maxColumns` options.
