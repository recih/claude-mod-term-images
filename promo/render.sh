#!/usr/bin/env bash
# Renders the promo animation to promo/out/term-images-<lang>.mp4 (1920 x 1080,
# 30 fps), in English and Chinese, after taking the store screenshots it shows.
#
#   promo/render.sh            # both languages
#   promo/render.sh zh         # one
#
# Needs node, ffmpeg, Chrome (CHROME=... for another browser) and the Maple
# Mono NF CN font (a Nerd Font, for the caption icons); puppeteer-core is
# installed into a temp folder the first time.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
out="$here/out"
tools="${TMPDIR:-${TEMP:-/tmp}}/term-images-promo-tools"
if [ $# -gt 0 ]; then langs=("$@"); else langs=(en zh); fi
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s\n' "$1"; fi; }

if [ ! -d "$tools/node_modules/puppeteer-core" ]; then
  mkdir -p "$tools"
  (cd "$tools" && npm i --silent --no-audit --no-fund puppeteer-core)
fi
export NODE_PATH
NODE_PATH=$(native "$tools/node_modules")
mkdir -p "$out"

node "$here/shots.cjs" "${langs[@]}"
for lang in "${langs[@]}"; do
  frames=$(mktemp -d "${TMPDIR:-/tmp}/term-images-frames.XXXXXX")
  node "$here/capture.cjs" --lang "$lang" --fps 30 --scale 1.5 --out "$(native "$frames")"
  ffmpeg -loglevel error -y -framerate 30 -i "$frames/%05d.png" \
    -c:v libx264 -preset slow -crf 18 -pix_fmt yuv420p -movflags +faststart \
    "$out/term-images-$lang.mp4"
  rm -rf "$frames"
  ls -la "$out/term-images-$lang.mp4" | awk '{printf "%8.1f MB  %s\n", $5 / 1048576, $NF}'
done
