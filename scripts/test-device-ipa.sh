#!/usr/bin/env bash
set -euo pipefail

# 在已同步 Web 资源的工程上跑单测，任何一组未通过都阻止打包。
out=dist/ci/ios-scan-tests
mkdir -p "$out"
node scripts/ios-sim-list.mjs --out "$out/sim-devices.json"
sim_udid=$(node -p "require('./$out/sim-devices.json').chosen.iphone.udid")

# AppTests 默认是播放验收用的 UI 测试包。四组单测直接编入被测源码，
# 在同级临时工程中改为无宿主 XCTest，避免启动 XCUITest 和辅助功能服务。
project="ios/App/NativeTests-$$.xcodeproj"
mkdir "$project"
trap 'rm -rf "$project"' EXIT
schemes=xcshareddata/xcschemes
mkdir -p "$project/$schemes"
sed -e 's/com\.apple\.product-type\.bundle\.ui-testing/com.apple.product-type.bundle.unit-test/' \
    -e '/TEST_TARGET_NAME = App;/d' \
    -e '/TestTargetID = /d' \
    -e '/PlaybackLyricTests\.swift in Sources/d' \
    ios/App/App.xcodeproj/project.pbxproj > "$project/project.pbxproj"
grep -Fq 'com.apple.product-type.bundle.unit-test' "$project/project.pbxproj"
sed "s/container:App\.xcodeproj/container:${project##*/}/g" \
    "ios/App/App.xcodeproj/$schemes/App.xcscheme" > "$project/$schemes/App.xcscheme"

suites=(DirectoryScanTests DiagnosticLogTests NowPlayingProgressTests WebPackageTests)
filters=()
for suite in "${suites[@]}"; do
  filters+=("-only-testing:AppTests/$suite")
done
xcodebuild test \
  -project "$project" \
  -scheme App \
  -configuration Debug \
  -parallel-testing-enabled NO \
  -destination "platform=iOS Simulator,id=$sim_udid" \
  "${filters[@]}" \
  -derivedDataPath "$1" \
  -resultBundlePath "$out/NativeTests.xcresult" \
  CODE_SIGNING_ALLOWED=NO \
  2>&1 | tee "$out/test.log" | tail -40
for suite in "${suites[@]}"; do
  grep -F "Test Suite '$suite' passed" "$out/test.log" || {
    echo "::error::未找到 $suite 通过记录"
    exit 1
  }
done
