#!/usr/bin/env bash
# Makes the images scripts/e2e.sh reads, one for each case the mod draws
# differently, each labelled with its format and size. Needs ImageMagick (magick).
#
#   scripts/test-images.sh [dir]   # default: test-images/generated
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-"$root/test-images/generated"}
mkdir -p "$out"

# A bold font this machine has; ImageMagick's default when none is found.
font=$(magick -list font 2>/dev/null | sed -n 's/^ *Font: \(Arial-Bold\|DejaVu-Sans-Bold\|Helvetica-Bold\|Liberation-Sans-Bold\)$/\1/p' | head -n 1)
font_args=()
if [ -n "$font" ]; then font_args=(-font "$font"); fi

# label <title> <subtitle> <width>: draw both, centred, white with a dark edge.
label() {
  local big=$(($3 / 8))
  local small=$((big * 2 / 5))
  printf '%s\n' "${font_args[@]}" -gravity center -fill white -stroke '#0009' \
    -strokewidth 3 -pointsize "$big" -annotate "+0-$((big / 3))" "$1" \
    -strokewidth 2 -pointsize "$small" -annotate "+0+$((big * 2 / 3))" "$2"
}
mapfile_label() { local IFS=$'\n'; read -r -d '' -a args < <(label "$@"; printf '\0') || true; }

# An opaque picture: plasma of two colours, labelled.
opaque() { # file width height colours title subtitle [extra magick args]
  local file=$1 w=$2 h=$3 colours=$4 title=$5 sub=$6
  shift 6
  mapfile_label "$title" "$sub" "$((w > h ? w : h))"
  magick -size "${w}x${h}" -seed 7 "plasma:$colours" "${args[@]}" "$@" "$out/$file"
}

# A transparent picture: a ringed planet on nothing, labelled.
planet() { # file title
  mapfile_label "$2" "500 × 500 · transparent" 500
  # The ring's far side, the planet over it, then the ring's near side over the planet.
  magick -size 500x500 xc:none \
    -fill none -stroke '#9b59d0' -strokewidth 18 -draw 'ellipse 250 270 225 62 180 360' \
    -fill '#ffb347' -stroke '#7a3e00' -strokewidth 6 -draw 'circle 250 250 250 95' \
    -fill none -stroke '#9b59d0' -strokewidth 18 -draw 'ellipse 250 270 225 62 0 180' \
    "${args[@]}" "$out/$1"
}

# PNG over 2 MiB: shrunk before it is drawn. Noise keeps it from compressing.
opaque png-large.png 1400 1000 fractal 'PNG' '1400 × 1000 · over 2 MiB'
# Small PNG, tall: drawn as it is, no conversion.
opaque png-tall.png 420 700 orchid-indigo 'PNG' '420 × 700 · tall'
# Tiny PNG: already drawn at its own size, so it offers no expand or view.
opaque png-small.png 160 100 khaki-sienna 'PNG' '160 × 100'
opaque jpeg.jpg 900 600 skyblue-navy 'JPEG' '900 × 600' -quality 85
opaque webp.webp 900 600 gold-firebrick 'WebP' '900 × 600' -quality 85
opaque gif.gif 600 400 lime-darkgreen 'GIF' '600 × 400'
planet alpha.png 'PNG'
planet alpha.webp 'WebP'
planet alpha.gif 'GIF'

# Animated GIF: the mod draws its first frame only.
frames=()
for n in 1 2 3; do
  colour=$(sed -n "${n}p" <<<$'#c0392b\n#27ae60\n#2980b9')
  mapfile_label "frame $n" 'animated GIF · 400 × 300' 400
  magick -size 400x300 "xc:$colour" "${args[@]}" "$out/frame-$n.png"
  frames+=("$out/frame-$n.png")
done
magick -delay 60 -loop 0 "${frames[@]}" "$out/animated.gif"
rm -f "${frames[@]}"

ls "$out"
