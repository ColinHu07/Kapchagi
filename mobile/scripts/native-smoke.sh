#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
device="${1:?Pass the dedicated simulator UUID}"
app=mobile/build/NativeSmoke.app
mkdir -p "$app/public/audio"
cp public/audio/piano.mp3 "$app/public/audio/piano.mp3"
cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.kapchagi.smoke</string>
<key>CFBundleExecutable</key><string>NativeSmoke</string>
<key>CFBundleName</key><string>Kapchagi Smoke</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>MinimumOSVersion</key><string>18.0</string>
<key>UIDeviceFamily</key><array><integer>1</integer></array>
<key>NSPhotoLibraryUsageDescription</key><string>Test the renderer with generated simulator fixtures.</string>
<key>NSPhotoLibraryAddUsageDescription</key><string>Create temporary test fixtures.</string>
<key>UILaunchScreen</key><dict/>
</dict></plist>
PLIST
xcrun swiftc -O -target arm64-apple-ios18.0-simulator -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  mobile/ios/App/App/Kapchagi/PhotoLibrary.swift \
  mobile/ios/App/App/Kapchagi/MontageTimeline.swift \
  mobile/ios/App/App/Kapchagi/MontageCompositor.swift \
  mobile/ios/App/App/Kapchagi/RecapRenderer.swift \
  mobile/tests/NativeSmoke.swift -o "$app/NativeSmoke"
codesign --force --sign - "$app"
xcrun simctl install "$device" "$app"
xcrun simctl privacy "$device" grant photos com.kapchagi.smoke
xcrun simctl launch "$device" com.kapchagi.smoke
echo 'Read Library/Application Support/Kapchagi/smoke.json in the harness data container for results.'
