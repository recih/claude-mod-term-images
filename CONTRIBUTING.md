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
types/index.d.ts     # the mod's $.state contract
tests/               # claude plugin test suite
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

`tsconfig.json` extends `.claude-plugin/types/tsconfig.json`. Claude Code writes that folder (the API types for your build) the first time it loads the mod, for example with `--plugin-dir` above. It is ignored by git, so type-checking works only after one load.

## Style

- Keep pure, testable logic in `hooks/pixels.ts`; keep engine calls in `hooks/register.tsx`.
- Declare every `$.state` value in `types/index.d.ts`.
- Add a test for each behaviour you change.
- Add a line to `CHANGELOG.md` under *Unreleased*.
