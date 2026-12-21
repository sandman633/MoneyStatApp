#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -z "${VITE_API_URL:-}" ]]; then
  npm run build -- --mode ios-preview
  grep -q "connect-src 'none'" dist/index.html
  name=MoneyStat-preview
else
  node -e 'const u=new URL(process.env.VITE_API_URL); if (u.protocol!=="https:" || u.username || u.password || u.search || u.hash || u.pathname!=="/") throw Error("Expected an HTTPS API origin")'
  npm run build
  name=MoneyStat
fi
if [[ -d ios/App ]]; then
  npx --no-install cap sync ios
else
  npx --no-install cap add ios
fi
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
xcrun lipo -verify_arch arm64 "$app/App"
mkdir -p "$out/Payload" release
ditto "$app" "$out/Payload/App.app"
ipa="$PWD/release/$name-unsigned.ipa"
(cd "$out" && ditto -c -k --norsrc --keepParent Payload "$ipa")
unzip -tq "$ipa"
unzip -p "$ipa" Payload/App.app/public/index.html | cmp dist/index.html -
