#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
mkdir -p mobile/build
xcrun swiftc -O mobile/ios/App/App/Kapchagi/MontageTimeline.swift \
  mobile/ios/App/App/Kapchagi/MontageCompositor.swift \
  mobile/tests/transitions.test.swift -o mobile/build/transition-tests
mobile/build/transition-tests
