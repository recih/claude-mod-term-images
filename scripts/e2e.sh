#!/usr/bin/env bash
# End-to-end check in a real Claude Code session, driven through herdr-core's `hc`:
# starts `claude --plugin-dir <this checkout>` in a background terminal, has it
# Read test images and name one in a reply, then checks what the terminal shows
# and what the mod logged.
#
#   scripts/e2e.sh                       # images made by scripts/test-images.sh
#   scripts/e2e.sh test-images/generated/jpeg.jpg  # these files instead
#   MENTIONED=path/to/a.png scripts/e2e.sh         # this file named in the reply
#   MODEL=sonnet scripts/e2e.sh                    # another model (default: haiku)
#
# Needs `hc` (on PATH, or set HC=...) and `claude`. It starts a real session,
# which uses your account; the model only Reads files and echoes a line, so
# the cheapest one, haiku, is the default. hc's terminals draw no kitty graphics, so the mod
# draws half-block cells there: this checks conversion, layout and errors, not
# kitty pictures. Exit code 0 when every picture was drawn.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
hc=${HC:-$(command -v hc || echo "${LOCALAPPDATA:-}/Programs/herdr-core/hc.exe")}
name="ti-e2e-$$"
work=$(mktemp -d "${TMPDIR:-/tmp}/term-images-e2e.XXXXXX")
log="$work/debug.log"
if [ $# -gt 0 ]; then files="$*"; else
  "$root/scripts/test-images.sh" >/dev/null
  files=""
  for one in png-large.png png-tall.png png-small.png jpeg.jpg webp.webp gif.gif alpha.png alpha.webp alpha.gif animated.gif; do
    files="$files test-images/generated/$one"
  done
fi

# A path as a native Windows program wants it, where there is cygpath.
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s\n' "$1"; fi; }
cleanup() { "$hc" kill "$name" >/dev/null 2>&1 || true; "$hc" rm "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

model=${MODEL:-haiku}
# A status line that prints nothing: yours would land in the screen this reads
# (and its files), with whatever it shows, such as your accounts.
settings="$work/settings.json"
printf '%s\n' '{"statusLine": {"type": "command", "command": "exit 0"}}' >"$settings"
echo "starting claude ($model) in hc terminal $name (log: $log)"
"$hc" run --bg --name "$name" --no-notify --cwd "$(native "$root")" \
  claude --model "$model" --settings "$(native "$settings")" --plugin-dir "$(native "$root")" --debug-file "$(native "$log")" >/dev/null
"$hc" wait "$name" --timeout 90 >/dev/null

echo "reading: $files"
"$hc" send "$name" "Read these files in parallel with the Read tool, then reply only with the word done: $files" >/dev/null
"$hc" wait "$name" --timeout 240 >/dev/null
# Conversions run in the background and draw the rows again when done.
sleep 3

"$hc" read "$name" --lines 400 >"$work/screen.txt"
failed=$(grep -c 'could not be drawn' "$work/screen.txt" || true)
pending=$(grep -c ': …\]' "$work/screen.txt" || true)
cells=$(grep -c '▀' "$work/screen.txt" || true)

# A reply that names an image file draws it under the reply's text.
mentioned=${MENTIONED:-test-images/generated/png-tall.png}
echo "naming in a reply: $mentioned"
"$hc" send "$name" "Without using any tool, reply with exactly this one line: the picture is at \`$mentioned\`" >/dev/null
"$hc" wait "$name" --timeout 120 >/dev/null
sleep 3
"$hc" read "$name" --lines 400 >"$work/screen-reply.txt"
replied=$(grep -a -c -E 'term-images: AssistantMessage .*: 1 image path\(s\), 1 on disk, 0 being looked for' "$log" || true)
errors=$(grep -a -E 'term-images: (png|scale|raster|transcript|mention)[: ]' "$log" || true)

echo "rows of half-block cells: $cells"
echo "could not be drawn:       $failed"
echo "still converting:         $pending"
echo "reply's file found:       $replied"
if [ -n "$errors" ]; then
  echo "errors in the debug log:"
  printf '%s\n' "$errors" | cut -c1-240
fi
echo "screen: $work/screen.txt, after the reply: $work/screen-reply.txt"

if [ "$failed" -eq 0 ] && [ "$pending" -eq 0 ] && [ "$cells" -gt 0 ] && [ "$replied" -gt 0 ] && [ -z "$errors" ]; then
  echo "PASS"
else
  grep -E 'could not be drawn|: …\]' "$work/screen.txt" | cut -c1-240 || true
  echo "FAIL"
  exit 1
fi
