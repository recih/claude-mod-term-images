<div align="center">

<img src=".claude-plugin/icon.png" width="140" alt="term-images">

# term-images

**在 Claude Code 终端里直接看图。**

[![Claude Code mod](https://img.shields.io/badge/Claude_Code-mod-d97757)](https://claude.com/claude-code)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[English](README.md) · 简体中文

</div>

https://github.com/user-attachments/assets/9d7a38f9-41a6-4681-861c-e8524f567d2a

## 功能

一个 [Claude Code](https://claude.com/claude-code) mod，直接在终端里显示会话中的图片：

- 📋 **发送前预览粘贴的图片**：输入框里每个 `[Image #N]` 都会在输入框上方显示一个缩略图。
- 💬 **对话记录中的图片**：已发送的粘贴图片显示在对应的用户消息下，`Read` 和 MCP 工具返回的图片显示在工具结果下（折叠的 `Read` 分组也支持）。
- 📎 **Claude 回复中提到的图片文件**：回复正文里像 `out/cat.png` 这样的路径，如果文件存在，就显示在这条回复下面。
- 🔍 **展开和打开**：点一下就能按终端宽度展开大图，或者用系统看图软件打开。

## 安装

在 Claude Code 终端会话的输入框中：

```
/plugin install term-images --marketplace recih/claude-mod-term-images
```

按 `y` 添加 marketplace，然后选择安装范围。

或者在 shell 中：

```sh
claude plugin install term-images --marketplace recih/claude-mod-term-images
```

### 依赖

- 支持 mod（hooks 模块）的 Claude Code。
- 图片转换（JPEG/GIF/WebP 转 PNG，以及色块模式的像素转换）需要 `PATH` 上有 `sips`（macOS 自带）或 [ImageMagick](https://imagemagick.org/)（`magick`）。

### 更新

这个 marketplace 发布新版本后，Claude Code 才会安装新版本。非 Anthropic 官方的 marketplace 默认不自动更新，可以手动更新：

```sh
claude plugin update term-images@claude-mod-term-images
```

或者打开自动更新，让 Claude Code 启动后在后台自动更新：在 `~/.claude/settings.json` 里加上：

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

新版本在下次会话或执行 `/reload-plugins` 后生效。

## 终端支持

图片由 Claude Code 自己绘制，只有部分终端能显示；其他终端里，这个 mod 用半块字符（`▀`）色块显示。

| 终端 | 效果 |
| ---- | ---- |
| <img src="https://raw.githubusercontent.com/ghostty-org/ghostty/4344d66ff2b8c9d865bc648d5ae4f96abed3757a/images/icons/icon_128@2x.png" width="20" height="20" alt="" align="absmiddle"> [Ghostty](https://ghostty.org/) | 原图 |
| <img src="https://raw.githubusercontent.com/kovidgoyal/kitty/3ad61c0e53da81d798fc910e3c74b885cf190ac2/logo/kitty.svg" width="20" height="20" alt="" align="absmiddle"> [kitty](https://sw.kovidgoyal.net/kitty/) | 原图 |
| <img src="https://raw.githubusercontent.com/herdrdev/herdr/e8d7d9705a7a2c89cef4dd42079379f05685af87/assets/logo.png" width="20" height="20" alt="" align="absmiddle"> [herdr desktop](https://herdr.dev/) | 原图（基于 Ghostty） |
| <img src="https://raw.githubusercontent.com/gnachman/iTerm2/d47d14052426f7a54fb5c159519f18a9ab1cf8b9/images/AppIcon.png" width="20" height="20" alt="" align="absmiddle"> [iTerm2](https://iterm2.com/) 3.5 及以上 | 只在 Claude Code 的全屏模式（`/tui fullscreen`）下显示原图 |
| tmux 3.3 及以上 | 设置 `set -g allow-passthrough on` 和 `set -g focus-events on`，并且外层终端是上面能显示原图的终端时，显示原图 |
| WezTerm、Konsole、[Rio](https://rioterm.com/) | 色块。它们实现了 kitty 图形协议，但 Claude Code 只在确认 Unicode 占位符可用的终端里画图，见下文 |
| Windows Terminal、VS Code、Warp、Alacritty、GNU screen 等 | 色块 |

`auto` 会在上面这些终端里先尝试显示原图；如果 Claude Code 表示画不出来（比如 iTerm2 不在全屏模式、tmux 没开 passthrough），就改用色块。`/term-images status` 会显示原因。

> [!TIP]
> 如果终端支持带 Unicode 占位符的 kitty 图形协议，只是 Claude Code 不认识它，可以用 `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` 启动 Claude Code 强制显示（Rio 需要在配置里开启 `kitty-unicode`；WezTerm 的占位符目前[有问题](https://github.com/wezterm/wezterm/issues/7807)）。不要在 GNU screen、3.3 以下的 tmux、tmux 弹出窗口，或者没开 `allow-passthrough` 的 tmux 里设置它，那样只会显示一个空框。

## 使用

`/term-images` 命令可以切换当前会话的模式：

```
/term-images            # 查看当前模式
/term-images status     # 同上
/term-images on         # 等同 auto
/term-images off
/term-images image
/term-images blocks
```

| 模式     | 效果                                                    |
| -------- | ------------------------------------------------------- |
| `auto`   | 在上面能显示图片的终端里显示原图，其他终端用半块字符色块（默认） |
| `image`  | 始终显示原图（kitty 图形协议）                           |
| `blocks` | 始终使用半块字符（`▀`）色块，任何真彩色终端都可用        |
| `off`    | 不显示                                                   |

### 回复中提到的图片文件

回复里以 `.png`、`.jpg`、`.jpeg`、`.gif`、`.webp` 结尾的路径（直接写的、反引号里的（路径含空格时用）、markdown 链接的目标，或者 `file://` 地址）会去磁盘上找，相对路径按会话所在目录解析。找到的文件显示在这条回复下面，最多 6 张，多出来的只显示数量。超过 4 MiB 的文件会先用 `sips` 或 ImageMagick 缩到 800 px，所以展开后没那么清晰。每条回复保留它第一次显示时的图：同一路径的文件内容变了，之后的回复显示新图，之前的回复不变。这只在当前 Claude Code 进程内有效，恢复会话后，之前的回复会显示文件现在的内容。回复之后才写出来的文件，出现后就会显示。不想要这个功能，可以把 `assistantImages` 设置关掉。

### 展开和打开

对话记录里每张图下面有一行说明，形如 `cat.png ↗ ↕`：

- **cat.png ↗**（文件名和图标是同一个链接）：用系统默认的图片浏览器打开原文件（`Read` 读的或回复里提到的文件）；没有原文件时，先把图片另存到临时目录再打开。文件名太长时截掉中间，不超过图的宽度；没有原文件的图（粘贴的、MCP 返回的）只显示 ↗。
- **↕**：在原地按终端宽度画大图，再点一次恢复。已经按原始大小显示的小图没有这个图标；在 ctrl+o 打开的完整对话记录里，图片本来就画成大图。
- **↻**：回复里提到的文件后来变了才会出现。图还是当时的，点一下换成文件现在的内容，只换这一条回复里的；换了之后不能再换回旧图。

在 Claude Code 的全屏模式下（能接收鼠标点击）直接单击即可。非全屏模式下只显示文件名和 ↗（↻ 换成不能点的 `≠`），按 Ctrl+单击（macOS 上是 Cmd+单击）由终端自己打开原文件；要看大图可以用 ctrl+o。

`icons` 设置决定用哪套图标：`unicode`（`↕`、`↗`、`↻`，大多数字体都能显示）、`nerd-font`（[Nerd Font](https://www.nerdfonts.com/) 里的 Material Design 图标）或 `none`（用文字代替，文件名本身就是打开链接：`cat.png · expand`）。

### 设置

在插件选项中设置（`/plugin` → term-images）：

| 选项              | 默认值    | 说明                                       |
| ----------------- | --------- | ------------------------------------------ |
| `mode`            | `auto`    | `auto`、`image`、`blocks` 或 `off`         |
| `maxRows`         | `8`       | 图片最大高度（终端行数）                   |
| `maxColumns`      | `64`      | 图片最大宽度（终端列数）                   |
| `icons`           | `unicode` | 链接图标：`unicode`、`nerd-font` 或 `none` |
| `assistantImages` | `true`    | 显示 Claude 回复中提到的图片文件           |

## 开发

见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 致谢

输入框上方缩略图的排版参考了 [claude-image-view](https://github.com/jarrodwatts/claude-image-view) 的 `fitRow`。

## 许可证

[MIT](LICENSE)
