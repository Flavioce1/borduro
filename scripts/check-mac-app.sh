#!/usr/bin/env bash
# Checks the macOS app inside each installer of dist/: a complete signature on both architectures, permission requests
# in French on a Mac in French, and a start of the one this Mac can run. Used by CI after packaging.
set -euo pipefail

work="$(mktemp -d)"
mount="$work/dmg"
trap 'hdiutil detach "$mount" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

shopt -s nullglob
images=(dist/*.dmg)
if [ "${#images[@]}" -eq 0 ]; then echo "No .dmg in dist/." >&2; exit 1; fi

# macOS can look into a volume just mounted (Spotlight, its malware scan) and refuse to eject it for a few seconds.
eject() {
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if hdiutil detach "$mount" >/dev/null 2>&1; then return; fi
    sleep 2
  done
  hdiutil detach "$mount" >/dev/null
}

cat >"$work/reason.js" <<'EOS'
ObjC.import("Foundation");
function run([app]) {
  return ObjC.unwrap($.NSBundle.bundleWithPath(app).objectForInfoDictionaryKey("NSMicrophoneUsageDescription"));
}
EOS

started=0
for image in "${images[@]}"; do
  echo "== $image"
  hdiutil attach "$image" -nobrowse -readonly -mountpoint "$mount" >/dev/null
  rm -rf "$work/Borduro.app"
  ditto "$mount/Borduro.app" "$work/Borduro.app"
  eject

  codesign --verify --deep --strict --verbose=2 "$work/Borduro.app"

  # Gatekeeper refuses any app without a certificate; what matters is that it does not find the signature broken.
  verdict="$(spctl --assess --type execute -vv "$work/Borduro.app" 2>&1 || true)"
  echo "$verdict"
  if grep -qiE "code has no resources|sealed resource|invalid signature|not signed at all|damaged" <<<"$verdict"; then
    echo "macOS finds the signature broken: a downloaded copy would be called damaged." >&2
    exit 1
  fi

  # Why Borduro asks for the microphone, as macOS says it to a rider in French.
  reason="$(osascript -l JavaScript "$work/reason.js" "$work/Borduro.app" -AppleLanguages "(fr)")"
  echo "$reason"
  if ! grep -q "bouton du micro" <<<"$reason"; then
    echo "The permission requests are not in French on a Mac in French." >&2
    exit 1
  fi

  binary="$work/Borduro.app/Contents/MacOS/Borduro"
  if [[ "$(lipo -archs "$binary")" == "$(uname -m)" ]]; then
    COACH_USER_DATA="$work/data" "$binary" >"$work/app.log" 2>&1 &
    pid=$!
    sleep 15
    if ! kill -0 "$pid" 2>/dev/null; then
      cat "$work/app.log" >&2
      echo "Borduro stopped within 15 s of its start." >&2
      exit 1
    fi
    kill "$pid"
    wait "$pid" 2>/dev/null || true
    started=1
  fi
done

if [ "$started" -eq 0 ]; then echo "No installer matches this Mac's architecture: the app was not started." >&2; exit 1; fi
echo "Signature complete, app started."
