#!/bin/bash
# Swap the Android launcher icon for one of the folders in app/icons/ (artwork used exactly as supplied).
#   ./set-icon.sh tower-two-routes            copy the icon into the Android project
#   ./set-icon.sh tower-two-routes --install  ...then build the APK and install it on the connected phone
#   ./set-icon.sh --list                      show the available folders and which one is installed
set -euo pipefail
cd "$(dirname "$0")"
RES=android/app/src/main/res
if [ "${1:-}" = "--list" ] || [ -z "${1:-}" ]; then
  cur="$(cat icons/.installed 2>/dev/null || echo none)"
  for d in icons/*/; do n="$(basename "$d")"; [ -d "$d/android/res" ] && echo "$([ "$n" = "$cur" ] && echo '* ' || echo '  ')$n"; done
  exit 0
fi
name="$1"; src="icons/$name/android/res"
[ -d "$src" ] || { echo "No such icon: $name (try --list)"; exit 1; }
# remove every launcher file from the previous icon so names never clash
find "$RES" -type f \( -name 'ic_launcher*' \) -delete
cp -R "$src"/. "$RES"/
echo "$name" > icons/.installed
echo "Installed $name into $RES"
if [ "${2:-}" = "--install" ]; then
  export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
  export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
  (cd android && ./gradlew :app:clean -q)   # a stale resource cache otherwise keeps the previous icon's files
  npm run android:apk
  apk="$(find android/app/build/outputs/apk -name '*debug*.apk' | head -1)"
  "$ANDROID_HOME/platform-tools/adb" install -r "$apk"
fi
