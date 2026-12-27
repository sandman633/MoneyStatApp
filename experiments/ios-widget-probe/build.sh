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
mkdir -p "$PWD/output"
for variant in group baseline; do
  stage="$out/$variant"
  mkdir -p "$stage/Payload"
  ditto "$app" "$stage/Payload/MoneyStatProbe.app"
  copy="$stage/Payload/MoneyStatProbe.app"
  # Ad-hoc signatures carry group metadata to the sideloader; not device
  # provisioning. Both app and widget must be re-signed by the installer.
  sign_args=(--force --sign - --timestamp=none)
  if [[ "$variant" == group ]]; then
    sign_args+=(--entitlements "$PWD/Probe.entitlements" --generate-entitlement-der)
  fi
  codesign "${sign_args[@]}" "$copy/$ext"
  codesign "${sign_args[@]}" "$copy"
  codesign --verify --deep --strict "$copy"
  if [[ "$variant" == group ]]; then
    codesign -d --entitlements :- "$copy" | grep -q 'group.app.moneystat.widgetprobe'
    codesign -d --entitlements :- "$copy/$ext" | grep -q 'group.app.moneystat.widgetprobe'
  fi
  ipa="$PWD/output/MoneyStatProbe-$variant.ipa"
  (cd "$stage" && ditto -c -k --norsrc --keepParent Payload "$ipa")
  unzip -tq "$ipa"
  unzip -l "$ipa" | grep 'Payload/MoneyStatProbe.app/PlugIns/MoneyStatProbeWidget.appex/Info.plist'
done
