#!/bin/sh
# Regenerates icons/icon-{16,32,48,128}.png from ThunderLaunch's apple-touch-icon
# (180x180). macOS only (uses sips). The PNGs are checked in, so building does
# not need this script.
set -eu
SOURCE="${1:-../ThunderLaunch/public/apple-touch-icon.png}"
OUT="$(dirname "$0")/../icons"
mkdir -p "$OUT"
for size in 16 32 48 128; do
  sips -s format png -z "$size" "$size" "$SOURCE" --out "$OUT/icon-$size.png" >/dev/null
done
echo "Icons written to $OUT"
