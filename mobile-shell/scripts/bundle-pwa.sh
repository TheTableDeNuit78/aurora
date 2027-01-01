#!/usr/bin/env bash
# Copies a built IPTVnator PWA (dist/apps/web of `pnpm nx build web --configuration=pwa`)
# into the Android project's assets so the APK ships it.
#   mobile-shell/scripts/bundle-pwa.sh /path/to/aurora/dist/apps/web
set -euo pipefail
SRC="${1:?usage: bundle-pwa.sh <dist/apps/web>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HERE/../android/app/src/main/assets/www"
test -f "$SRC/index.html" || { echo "no index.html in $SRC — build the PWA first (pnpm nx build web --configuration=pwa)"; exit 1; }
mkdir -p "$DEST"
# Purge the previous bundle but keep the tracked placeholder; AAPT ignores dotfiles,
# so .gitkeep never ships in the APK.
find "$DEST" -mindepth 1 ! -path "$DEST/.gitkeep" -delete
cp -R "$SRC"/. "$DEST"/
# The worker of the page's database (4.12): its name never changes, and the shell never lets a phone keep it.
node "$HERE/../../apps/electron-backend/build-phone-worker.js"
cp "$HERE/../../dist/apps/phone-worker/phone-base.worker.js" "$DEST"/
# Service worker files are never served by the shell; drop them to keep the APK small.
rm -f "$DEST"/ngsw-worker.js "$DEST"/ngsw.json "$DEST"/safety-worker.js "$DEST"/worker-basic.min.js
# Every font comes twice, the .woff2 named first: the phone (Android 14 and newer) opens that one, and
# never asks for the old .woff copy. 646 KB less; check-apk.mjs refuses an app whose font is missing.
find "$DEST" -name '*.woff' -delete
# Browsers and stores want an icon of every size; the phone's own is Android's. Those no file of the page
# names stay out: 12 of the 19, 140 KB less; check-apk.mjs refuses an app where one it names is missing.
asked="$(grep -rhoE --include='*.js' --include='*.css' --include='*.html' --include='*.webmanifest' 'assets/icons/[A-Za-z0-9._-]+' "$DEST" | sort -u)" \
  || { echo "the page in $SRC names no icon — built some other way?"; exit 1; }
for icon in "$DEST"/assets/icons/*; do
  grep -qxF "assets/icons/$(basename "$icon")" <<<"$asked" || rm -f "$icon"
done
# The first channel opened never waits for the player's code to be prepared.
node "$HERE/ready-player-code.mjs" "$DEST"
echo "PWA bundled into $DEST ($(du -sh "$DEST" | cut -f1), $(find "$DEST" -type f | wc -l) files)"
