#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo "Run on macOS 14+ with Xcode tools" >&2; exit 1; }
export MACOSX_DEPLOYMENT_TARGET=14.0
version="$(node -p "require('./package.json').version")"
out="$PWD/release"
mkdir -p "$out" .tools
temp="$(mktemp -d "$PWD/.tools/macos.XXXXXX")"
pnpm install --frozen-lockfile
pnpm test
pnpm build
clang -fsyntax-only -fobjc-arc -fblocks -mmacosx-version-min=14.0 src-tauri/src/computer/window.m
rustup target add aarch64-apple-darwin x86_64-apple-darwin
host="$(rustc -vV | sed -n 's/^host: //p')"
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --target "$host"
pnpm exec tauri build --ci --target universal-apple-darwin --bundles app -- --locked
app="$PWD/src-tauri/target/universal-apple-darwin/release/bundle/macos/Wittera.app"
appbin="$app/Contents/MacOS"
test -d "$appbin"
exe=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")
lipo -verify_arch arm64 x86_64 "$appbin/$exe"
fetch_gh(){
  local arch="$1" digest="$2"
  local file="gh_2.108.0_macOS_$arch.zip"
  curl -fsSL --retry 3 "https://github.com/cli/cli/releases/download/v2.108.0/$file" -o "$temp/$file"
  echo "$digest  $temp/$file" | shasum -a 256 -c -
  ditto -x -k "$temp/$file" "$temp/$arch"
  local cli
  cli="$(find "$temp/$arch" -type f -path '*/bin/gh' -print -quit)"
  test -n "$cli"
  cp "$cli" "$temp/gh-$arch"
}
fetch_gh arm64 1d64e18a3b08c9c22109179b4c7e71efee59851afdcf36a67f0dbedbb77dc509
fetch_gh amd64 6cbee34b495083414c5d24539741b1cd0628ac96f8ee1007ca205f1a4a3f50c4
lipo -create "$temp/gh-arm64" "$temp/gh-amd64" -output "$appbin/gh"
chmod +x "$appbin/gh"
lipo -verify_arch arm64 x86_64 "$appbin/gh"
cp "$(find "$temp/arm64" -type f -name LICENSE -print -quit)" "$app/Contents/Resources/GitHub-CLI-LICENSE.txt"
cp example/mcp.mjs "$app/Contents/Resources/mcp-example.mjs"
codesign --force --sign - "$appbin/gh"
codesign --force --sign - "$app"
codesign --verify --deep --strict --verbose=2 "$app"
"$appbin/gh" --version
mkdir "$temp/disk"
ditto "$app" "$temp/disk/Wittera.app"
ln -s /Applications "$temp/disk/Applications"
cp README.md "$temp/disk/README.md"
dmg="$out/Wittera-$version-macOS-universal.dmg"
hdiutil create -quiet -ov -format UDZO -fs HFS+ -volname Wittera -srcfolder "$temp/disk" "$dmg"
hdiutil verify "$dmg"
shasum -a 256 "$dmg"
