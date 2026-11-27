# term-images

[English](README.md) | [简体中文](README.zh-CN.md)

一个 [Claude Code](https://claude.com/claude-code) mod，直接在终端里显示会话中的图片：

- **发送前预览粘贴的图片**：输入框里每个 `[Image #N]` 都会在输入框上方显示一个缩略图。
- **对话记录中的图片**：已发送的粘贴图片显示在对应的用户消息下，`Read` 和 MCP 工具返回的图片显示在工具结果下（折叠的 `Read` 分组也支持）。
- **Claude 回复中提到的图片文件**：回复正文里像 `out/cat.png` 这样的路径，如果文件存在，就显示在这条回复下面。

## 显示方式

| 模式     | 效果                                                    |
| -------- | ------------------------------------------------------- |
| `auto`   | 在 Ghostty 或 kitty 中用 kitty 图形协议，其他终端用半块字符色块（默认） |
| `image`  | 始终使用 kitty 图形协议                                  |
| `blocks` | 始终使用半块字符（`▀`）色块，任何真彩色终端都可用        |
| `off`    | 不显示                                                   |

如果 Claude Code 判断当前终端不能显示 kitty 图片，`auto` 会退回到色块模式。用 `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` 启动 Claude Code 可以强制显示。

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

### 回复中提到的图片文件

回复里以 `.png`、`.jpg`、`.jpeg`、`.gif`、`.webp` 结尾的路径（直接写的、反引号里的（路径含空格时用）、markdown 链接的目标，或者 `file://` 地址）会去磁盘上找，相对路径按会话所在目录解析。找到的文件显示在这条回复下面，最多 6 张，多出来的只显示数量。超过 4 MiB 的文件会先用 `sips` 或 ImageMagick 缩到 800 px，所以展开后没那么清晰。如果文件是回复之后才由命令写出来的，会再找几次。不想要这个功能，可以把 `assistantImages` 设置关掉。

### 展开和打开

对话记录里每张图下面有一行说明，形如 `cat.png ↗ ↕`：

- **cat.png ↗**（文件名和图标是同一个链接）：用系统默认的图片浏览器打开原文件（`Read` 读的或回复里提到的文件）；没有原文件时，先把图片另存到临时目录再打开。文件名太长时截掉中间，不超过图的宽度；没有原文件的图（粘贴的、MCP 返回的）只显示 ↗。
- **↕**：在原地按终端宽度画大图，再点一次恢复。已经按原始大小显示的小图没有这个图标；在 ctrl+o 打开的完整对话记录里，图片本来就画成大图。

在 Claude Code 的全屏模式下（能接收鼠标点击）直接单击即可。非全屏模式下只显示文件名和 ↗，按 Ctrl+单击（macOS 上是 Cmd+单击）由终端自己打开原文件；要看大图可以用 ctrl+o。

`icons` 设置决定用哪套图标：`unicode`（`↕`、`↗`，大多数字体都能显示）、`nerd-font`（[Nerd Font](https://www.nerdfonts.com/) 里的 Material Design 图标）或 `none`（用文字代替，文件名本身就是打开链接：`cat.png · expand`）。

### 设置

在插件选项中设置（`/plugin` → term-images）：

| 选项         | 默认值 | 说明                               |
| ------------ | ------ | ---------------------------------- |
| `mode`       | `auto` | `auto`、`image`、`blocks` 或 `off` |
| `maxRows`    | `16`   | 图片最大高度（终端行数）           |
| `maxColumns` | `64`   | 图片最大宽度（终端列数）           |
| `icons`      | `unicode` | 链接图标：`unicode`、`nerd-font` 或 `none` |
| `assistantImages` | `true` | 显示 Claude 回复中提到的图片文件 |

## 开发

见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 致谢

输入框上方缩略图的排版参考了 [claude-image-view](https://github.com/jarrodwatts/claude-image-view) 的 `fitRow`。

## 许可证

[MIT](LICENSE)
