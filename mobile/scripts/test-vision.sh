#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
mkdir -p mobile/build
xcrun swiftc mobile/ios/App/App/Kapchagi/VisualAnalysis.swift \
  mobile/ios/App/App/Kapchagi/MontageTimeline.swift \
  mobile/tests/vision.test.swift -o mobile/build/vision-tests
mobile/build/vision-tests
