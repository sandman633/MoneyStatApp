#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
ruby generate_project.rb
xcodebuild -project MoneyStatProbe.xcodeproj -scheme MoneyStatProbe \
  -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath "$out/build" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
app="$out/build/Build/Products/Release-iphoneos/MoneyStatProbe.app"
ext="PlugIns/MoneyStatProbeWidget.appex"
test -s "$app/MoneyStatProbe"
test -s "$app/$ext/MoneyStatProbeWidget"
plutil -lint "$app/Info.plist" "$app/$ext/Info.plist" Probe.entitlements
xcrun lipo "$app/MoneyStatProbe" -verify_arch arm64
xcrun lipo "$app/$ext/MoneyStatProbeWidget" -verify_arch arm64
mkdir -p "$PWD/output" "$out/stage/Payload"
ditto "$app" "$out/stage/Payload/MoneyStatProbe.app"
copy="$out/stage/Payload/MoneyStatProbe.app"
# Ad-hoc metadata only; the user must re-sign both binaries with their Apple ID.
# The placeholder prefix is replaced by the sideloader if it supports custom groups.
for target in host extension; do
  cp Probe.entitlements "$out/$target.plist"
  bundle="app.moneystat.widgetprobe"
  if [[ "$target" == extension ]]; then bundle="$bundle.widget"; fi
  /usr/libexec/PlistBuddy -c "Add :application-identifier string 0000000000.$bundle" "$out/$target.plist"
done
codesign --force --sign - --timestamp=none --entitlements "$out/extension.plist" --generate-entitlement-der "$copy/$ext"
codesign --force --sign - --timestamp=none --entitlements "$out/host.plist" --generate-entitlement-der "$copy"
codesign --verify --deep --strict "$copy"
for binary in "$copy" "$copy/$ext"; do
  codesign -d --entitlements :- "$binary" > "$out/actual.plist"
  grep -q 'keychain-access-groups' "$out/actual.plist"
  grep -q '0000000000.app.moneystat.widgetprobe.shared' "$out/actual.plist"
  if grep -q 'com.apple.security.application-groups' "$out/actual.plist"; then exit 1; fi
done
ipa="$PWD/output/MoneyStatProbe-keychain.ipa"
(cd "$out/stage" && ditto -c -k --norsrc --keepParent Payload "$ipa")
unzip -tq "$ipa"
unzip -l "$ipa" | grep 'Payload/MoneyStatProbe.app/PlugIns/MoneyStatProbeWidget.appex/Info.plist'
