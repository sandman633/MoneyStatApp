#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -n "${VITE_API_URL:-}" ]]; then
  node -e 'const u=new URL(process.env.VITE_API_URL); if (u.protocol!=="https:" || u.username || u.password || u.search || u.hash || u.pathname!=="/") throw Error("Expected an HTTPS API origin")'
fi
npm run build
name=MoneyStat
if [[ -d ios/App ]]; then
  npx --no-install cap sync ios
else
  npx --no-install cap add ios
fi
ruby scripts/ios-widget.rb
if [[ "${1:-}" == "--prepare" ]]; then exit 0; fi
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
xcodebuild -workspace ios/App/App.xcworkspace -scheme App \
  -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath "$out/build" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
app="$out/build/Build/Products/Release-iphoneos/App.app"
test -s "$app/public/index.html"
cmp dist/index.html "$app/public/index.html"
plutil -lint "$app/Info.plist"
xcrun lipo "$app/App" -verify_arch arm64
widget="$app/PlugIns/MoneyStatQuickWidget.appex"
test -s "$widget/MoneyStatQuickWidget"
plutil -lint "$widget/Info.plist"
xcrun lipo "$widget/MoneyStatQuickWidget" -verify_arch arm64
/usr/libexec/PlistBuddy -c 'Print :NSExtension:NSExtensionPointIdentifier' "$widget/Info.plist" | grep -Fx com.apple.widgetkit-extension
/usr/libexec/PlistBuddy -c 'Print :CFBundleURLTypes' "$app/Info.plist" | grep -F moneystat-widget
mkdir -p "$out/Payload" release
ditto "$app" "$out/Payload/App.app"
ipa="$PWD/release/$name-unsigned.ipa"
(cd "$out" && ditto -c -k --norsrc --keepParent Payload "$ipa")
unzip -tq "$ipa"
unzip -l "$ipa" | grep -F "Payload/App.app/PlugIns/MoneyStatQuickWidget.appex/Info.plist"
unzip -p "$ipa" Payload/App.app/public/index.html | cmp dist/index.html -
