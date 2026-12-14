#!/bin/bash
set -euo pipefail
arch=${1:?expected native architecture}
version=$(node -p 'require("./package.json").version')
images=(src-tauri/target/release/bundle/dmg/*.dmg)
[[ ${#images[@]} == 1 && -f "${images[0]}" ]]
image="${images[0]}"
hdiutil verify "$image"

tmp=$(mktemp -d)
mount="$tmp/volume"
mkdir "$mount" "$tmp/home"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$image"
trap 'hdiutil detach "$mount"' EXIT
test "$(readlink "$mount/Applications")" = /Applications
ditto "$mount/Lume.app" "$tmp/Lume.app"
app="$tmp/Lume.app"
plist="$app/Contents/Info.plist"
plutil -lint "$plist"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")" = "$version"
test "$(/usr/libexec/PlistBuddy -c 'Print :NSAppTransportSecurity:NSExceptionDomains:127.0.0.1:NSExceptionAllowsInsecureHTTPLoads' "$plist")" = true
binary="$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$plist")"
actual_arch=$(lipo -archs "$binary")
echo "Expected $arch, found $actual_arch"
test "$actual_arch" = "$arch"
codesign --verify --deep --strict --verbose=2 "$app"

# Use the app copied from the read-only image, with an empty home on the CI runner.
HOME="$tmp/home" "$binary" >"$tmp/startup.log" 2>&1 &
pid=$!
sleep 10
if ! kill -0 "$pid" 2>/dev/null; then
  echo "Lume exited during startup"
  wait "$pid" || true
  exit 1
fi
kill "$pid"
wait "$pid" || true
mkdir -p release/macos
name="Lume_${version}_macOS_${arch}.dmg"
cp "$image" "release/macos/$name"
cd release/macos
shasum -a 256 "$name" | tee "$name.sha256"
