#!/usr/bin/env bash
# Run after npm run desktop:win.
# Usage: bash scripts/package-sfx.sh /path/to/7zSD.sfx
set -euo pipefail
SFX_MODULE="${1:?Pass the official Windows 7zSD.sfx module path}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${TMPDIR:-/tmp}/ultracratedigger-sfx"
rm -rf "$WORK"
mkdir -p "$WORK"
cp -a "$ROOT/release/AUTO_CRATE_DIGGER-win32-x64" "$WORK/AUTO_CRATE_DIGGER"
# Optional locales: retain English and Spanish in the delivered package.
find "$WORK/AUTO_CRATE_DIGGER/locales" -type f ! -name en-US.pak ! -name es.pak -delete
(
  cd "$WORK"
  7z a -t7z -m0=lzma2 -mx=7 AUTO_CRATE_DIGGER.7z AUTO_CRATE_DIGGER
)
cat "$SFX_MODULE" "$ROOT/desktop/sfx-config.txt" "$WORK/AUTO_CRATE_DIGGER.7z" \
  > "$ROOT/release/AUTO_CRATE_DIGGER_Play.exe"
7z t "$ROOT/release/AUTO_CRATE_DIGGER_Play.exe"
