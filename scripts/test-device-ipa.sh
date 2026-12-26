#!/usr/bin/env bash
set -euo pipefail

# 在已同步 Web 资源的工程上跑单测，任何一组未通过都阻止打包。
out=dist/ci/ios-scan-tests
mkdir -p "$out"
node scripts/ios-sim-list.mjs --out "$out/sim-devices.json"
sim_udid=$(node -p "require('./$out/sim-devices.json').chosen.iphone.udid")

suites=(DirectoryScanTests DiagnosticLogTests NowPlayingProgressTests WebPackageTests)
filters=()
for suite in "${suites[@]}"; do
  filters+=("-only-testing:AppTests/$suite")
done
xcodebuild test \
  -project ios/App/App.xcodeproj \
  -scheme App \
  -configuration Debug \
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
