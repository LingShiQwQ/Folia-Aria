#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo="$PWD"
xcrun --sdk iphoneos --show-sdk-version
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

export FOLIA_WEB_REF="$work/folia-web-reference"
git init -q "$FOLIA_WEB_REF"
git -C "$FOLIA_WEB_REF" fetch --depth 1 https://github.com/chthollyphile/folia-major.git a82d000d077e4731427bff895db5dc6b3c3c8c7b
git -C "$FOLIA_WEB_REF" checkout -q --detach FETCH_HEAD
npm ci
(cd "$FOLIA_WEB_REF" && npm ci)
VITE_FOLIA_FIXTURE=0 npm run web:build

xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -sdk iphoneos -destination 'generic/platform=iOS' -derivedDataPath "$work/build" \
  CODE_SIGNING_ALLOWED=NO build

app="$work/build/Build/Products/Release-iphoneos/App.app"
platform="$(/usr/libexec/PlistBuddy -c 'Print :DTPlatformName' "$app/Info.plist")"
[[ "$platform" == iphoneos ]]
test -s "$app/public/index.html"
mkdir "$work/Payload"
ditto "$app" "$work/Payload/App.app"
cp "$repo/LICENSE" "$work/Payload/App.app/LICENSE"
printf 'Folia iOS source: https://github.com/LingShiQwQ/Folia-iOS/tree/%s\nUpstream Folia: https://github.com/chthollyphile/folia-major/tree/%s\n' \
  "$(git rev-parse HEAD)" "$(git -C "$FOLIA_WEB_REF" rev-parse HEAD)" > "$work/Payload/App.app/SOURCE.txt"
(cd "$work" && /usr/bin/zip -qry Folia-unsigned.ipa Payload)
unzip -tq "$work/Folia-unsigned.ipa"
mkdir -p "$repo/dist"
mv "$work/Folia-unsigned.ipa" "$repo/dist/Folia-unsigned.ipa"
