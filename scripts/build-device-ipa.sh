#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo="$PWD"
xcrun --sdk iphoneos --show-sdk-version

ios_layout="${FOLIA_IOS_LAYOUT:-sonnet}"
case "$ios_layout" in
  upstream | sonnet) ;;
  *)
    echo "FOLIA_IOS_LAYOUT 只接受 upstream 或 sonnet，收到：$ios_layout" >&2
    exit 1
    ;;
esac
sonnet_sha='7bc025c19827cf8f8683cb6ec27b56c8b5639a47'
default_ipa=Folia-Aria-unsigned.ipa
if [[ "$ios_layout" == sonnet ]]; then default_ipa=Folia-Aria-sonnet-preview.ipa; fi
ipa_name="${FOLIA_IPA_NAME:-$default_ipa}"
ipa_build="${FOLIA_IPA_BUILD:-}"
ios_audio="${FOLIA_IOS_AUDIO:-native}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

export FOLIA_WEB_REF="$work/folia-web-reference"
git init -q "$FOLIA_WEB_REF"
git -C "$FOLIA_WEB_REF" fetch --depth 1 https://github.com/chthollyphile/folia-major.git a82d000d077e4731427bff895db5dc6b3c3c8c7b
git -C "$FOLIA_WEB_REF" checkout -q --detach FETCH_HEAD
npm ci
(cd "$FOLIA_WEB_REF" && npm ci)
echo "移动样式布局: $ios_layout"
VITE_FOLIA_FIXTURE=0 FOLIA_IOS_LAYOUT="$ios_layout" FOLIA_IOS_AUDIO="$ios_audio" npm run web:build

# 工程条目由脚本重建：容器重新生成后也不会漏掉原生文件与测试条目。
node scripts/ios-add-native.mjs
node scripts/ios-add-tests.mjs

if [[ "${FOLIA_RUN_SCAN_TESTS:-0}" == 1 ]]; then
  bash scripts/test-device-ipa.sh "$work/build-scan"
fi

# 构建号覆盖只在给了 FOLIA_IPA_BUILD 时生效；macOS 自带 bash 3.2，空数组要这样展开。
build_version=()
[[ -n "$ipa_build" ]] && build_version=("CURRENT_PROJECT_VERSION=$ipa_build")
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -sdk iphoneos -destination 'generic/platform=iOS' -derivedDataPath "$work/build" \
  CODE_SIGNING_ALLOWED=NO ${build_version[@]+"${build_version[@]}"} build

app="$work/build/Build/Products/Release-iphoneos/App.app"
platform="$(/usr/libexec/PlistBuddy -c 'Print :DTPlatformName' "$app/Info.plist")"
[[ "$platform" == iphoneos ]]
test -s "$app/public/index.html"
if [[ -n "${FOLIA_WEB_PUBLIC_KEY:-}" ]]; then
  [[ "$FOLIA_WEB_PUBLIC_KEY" =~ ^[A-Za-z0-9+/]{43}=$ ]] || exit 1
  /usr/libexec/PlistBuddy -c "Add :FoliaWebPublicKey string $FOLIA_WEB_PUBLIC_KEY" "$app/Info.plist"
fi
bundled_build="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$app/Info.plist")"
echo "包内构建号: $bundled_build"
mkdir "$work/Payload"
ditto "$app" "$work/Payload/App.app"
cp "$repo/LICENSE" "$work/Payload/App.app/LICENSE"
printf 'Folia-Aria source: https://github.com/LingShiQwQ/Folia-Aria/tree/%s\nUpstream Folia: https://github.com/chthollyphile/folia-major/tree/%s\nLayout: %s\nLocal audio: %s\nSonnet reference: https://github.com/Folia-CE/folia-sonnet/tree/%s\nBuild version: %s\n' \
  "$(git rev-parse HEAD)" "$(git -C "$FOLIA_WEB_REF" rev-parse HEAD)" "$ios_layout" "$ios_audio" "$sonnet_sha" "$bundled_build" > "$work/Payload/App.app/SOURCE.txt"
(cd "$work" && /usr/bin/zip -qry package.ipa Payload)
unzip -tq "$work/package.ipa"
mkdir -p "$repo/dist"
mv "$work/package.ipa" "$repo/dist/$ipa_name"
echo "产出: dist/$ipa_name"
