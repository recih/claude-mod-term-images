# Contributing

Issues and pull requests are welcome.

## Layout

```
.claude-plugin/
  plugin.json        # the mod's manifest and user options
  marketplace.json   # makes this repository a marketplace
hooks/
  hooks.json         # names the hooks module
  register.tsx       # the hooks: commands, drawing, draft polling
  pixels.ts          # pure helpers: image sizes, box fitting, BMP to cells
  mentions.ts        # pure helpers: image paths in a reply's text, resolved
types/index.d.ts     # the mod's $.state contract
tests/               # claude plugin test suite
scripts/e2e.sh       # end-to-end check in a real session (hc)
scripts/test-images.sh # makes test-images/generated (ImageMagick)
promo/               # the demo video: an HTML animation, rendered by promo/render.sh
```

## Running it from a checkout

```sh
claude --plugin-dir /path/to/claude-mod-term-images
```

The engine hot-reloads the mod when its files change.

## Checks

Run all three before opening a pull request:

```sh
claude plugin validate .   # manifest, marketplace and module
claude plugin test .       # the test suite
npx -p typescript tsc -p . # type-check
```

### End to end

`claude plugin test` mocks the engine's world. To see the mod in a real Claude Code session, with real conversions:

```sh
scripts/e2e.sh                        # images made by scripts/test-images.sh
scripts/e2e.sh test-images/generated/jpeg.jpg  # these files instead
MODEL=sonnet scripts/e2e.sh           # another model (default: haiku)
```

It needs herdr-core's `hc` (on `PATH`, or `HC=/path/to/hc`), `claude`, and ImageMagick for the images. `scripts/test-images.sh` makes one image for each case the mod draws differently (a PNG over 2 MiB, a small tall PNG, a tiny PNG, JPEG, WebP, GIF, transparent PNG, WebP and GIF, an animated GIF), each labelled with its format; `test-images/` is ignored by git. It starts `claude --plugin-dir .` in a background `hc` terminal with a debug log, has it `Read` the images and then name one in a reply, then fails if the reply's file was not found, the screen shows `could not be drawn` or a picture still converting, or the log has a conversion error. It starts a real session, which uses your account, on haiku by default: the model only reads files and echoes a line. Its status line prints nothing, so yours (and what it shows, such as your accounts) stays out of the screen it reads. `hc` terminals draw no kitty graphics, so this covers conversion, layout and errors in block mode; kitty pictures still need a look in a real terminal.

`tsconfig.json` extends `.claude-plugin/types/tsconfig.json`. Claude Code writes that folder (the API types for your build) the first time it loads the mod, for example with `--plugin-dir` above. It is ignored by git, so type-checking works only after one load.

## Style

- Keep pure, testable logic in `hooks/pixels.ts` and `hooks/mentions.ts`; keep engine calls in `hooks/register.tsx`.
- Declare every `$.state` value in `types/index.d.ts`.
- Add a test for each behaviour you change.
- Add a line to `CHANGELOG.md` under *Unreleased*.
- Write commit messages as [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/): `feat: ...`, `fix: ...`, `docs: ...`, `test: ...`, `chore: ...`.
