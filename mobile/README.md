# Kapchagi for iPhone

An installed iOS app using the existing Kapchagi design, a bundled React interface, PhotoKit library access, and AVFoundation video export. The website and Electron desktop app remain separate targets.

## Run

Use Node 22.13+ (Node 24 recommended), Xcode with an installed iOS simulator runtime, and the repository's existing npm dependencies.

From the repository root:

```sh
npm ci
npm run mobile:sync
npm run mobile:open
```

In Xcode, choose the **App** scheme and an iPhone simulator, then Run. If command-line tools point at Command Line Tools rather than Xcode, set `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` for the command.

For a physical iPhone, connect and unlock it, trust this Mac, choose the phone in Xcode, and choose your Apple development team under **Signing & Capabilities**. Enable Developer Mode on the phone if Xcode requests it, then Run. No Google credentials or ChatGPT account are needed for this local version. App Store/TestFlight distribution is a separate signing and release step.

Free personal-team builds expire after seven days and allow three development apps on a device at once. Rebuild/install to renew the profile. If iOS reports an untrusted developer, use Settings → General → VPN & Device Management to trust your own development profile.

## Photo access and selection

- Start your recap → Continue → the iOS Photos permission prompt. **Full Access** permits automatic selection across the accessible Apple Photos library. Limited access works too, but the app clearly says only allowed photos are considered.
- Scan all asset metadata from local January 1, 2026 through the current time. Every eligible image or video poster in that range goes through on-device Apple Vision image classification, face/body detection, text detection and visual-similarity analysis. iOS 18+ also supplies image aesthetics and utility-image classification.
- Hidden assets, screenshots and screen recordings are excluded. Image candidates must also contain camera make/model metadata. This intentionally skips downloaded images with no camera metadata, including real photos whose metadata was stripped. It is not a perfect classifier.
- Content gates reject documents/test papers, utility photos, ordinary object shots, routine classroom/desk scenes and passive solo portraits with no clear moment cue. A face, bright colors or aesthetics alone cannot qualify an image. Visible smiles, groups, celebrations, sports/games, performances, dress-up, scenery and outings provide evidence of a memorable moment. Classroom context is allowed for clear events or smiling friends; one smiling presenter does not override lecture/board cues. These are image-model heuristics, not an understanding of happiness, humor or personal significance. Quality comes before bounded date/content-variety bonuses. Favorites cannot override a rejection. Burst and visual-similarity checks reduce repeat shots.
- Small previews are fetched for analysis, including from iCloud when necessary. Results are cached locally and invalidated when an asset changes. After reviewing the whole range, up to 720 ranked candidates are considered for a pool of 180 prepared, distinct camera photos/clips. The final strip shows exactly what is exported.
- The default is a 60-second recap with up to 102 photos/clips; 30 seconds targets 51 and 90 seconds targets 153. These are pacing budgets, not quotas: short libraries use fewer items and produce shorter videos without filler or repeated photos. Counts distinguish images reviewed from items selected.
- This accesses the **Apple/device Photos library**, not photos that exist only in Google Photos. The image models and scoring rules run locally; no cloud model or account is used. Selection is subjective and can be edited. It does not reliably understand humor, personal significance or whether a place is new to you. Video selection currently analyzes its poster image, not the full action/audio of a clip.

## Recap

Edit captions/crop, inspect why an image was chosen, remove photos, choose 30/60/90 seconds and tall/wide format, and use the included instrumental or an audio file from Files. Open an older draft and tap **Photos → Find my highlights** or **Refresh** to run visual selection. Selection version 2 invalidates earlier analysis caches and prompts older drafts to refresh. Refresh preserves music, duration, format, manual exclusions and edits for retained images; it replaces the automatic photo picks.

Export uses 720 × 1280 or 1280 × 720 H.264 at 30 fps. The montage has a short opening hold, varied fast cuts, occasional four-photo grids, subtle movement, a longer ending and music fades. Selected boundaries use a motion-blurred whip pan, a zoom transition, staggered sliding panels, or four grid tiles assembling/peeling away. Effects finish on the existing cut point and occupy at most 42% of the shorter adjacent shot, preserving readable hold time; very short shots keep a clean cut. Incoming video starts during the overlap and continues from the same playback position afterward. A local pulse/phase estimate aligns nearby cuts without cutting at every beat. All selected items appear once. Keep the app in the foreground during review/export. Finished MP4s can be saved to Photos or shared. Drafts, image analysis, previews, music and exports stay in app storage. Optional place-name lookup sends rounded photo coordinates (about 1 km precision) to Apple’s geocoding service; images and videos are not sent. City/time-zone results are cached locally, with a bounded lookup budget and a date-only fallback when unavailable. The app does not request current device location. Deleting the app removes its local copies; videos already saved to Photos remain there.

## Checks

```sh
npm run mobile:test
npm run mobile:build
npx tsc --noEmit
```

Test fixtures can be generated with `xcrun swift mobile/scripts/make-test-fixtures.swift mobile/build/test-fixtures`, then imported into a dedicated simulator using `xcrun simctl addmedia`. They include synthetic camera images across 2026, a 2025 photo, a screenshot, a non-camera image, two bundled real-photo samples and a test paper with camera metadata. No personal photos are needed.

`bash mobile/scripts/test-vision.sh` runs content-gate tests, timeline invariants and real Vision model checks on macOS 15+. `bash mobile/scripts/test-transitions.sh` checks the shared native compositor in both orientations and directions: exact endpoints, no blank seams, orientation continuity, intermediate blending and transition timing across different library sizes. `bash mobile/scripts/native-smoke.sh SIMULATOR_UUID` installs an isolated simulator harness, creates 102 numbered test frames and renders a full 60-second montage. Allow its access to the synthetic simulator library, then allow deletion of its 102 generated fixtures. Its data container's `Library/Application Support/Kapchagi/smoke.json` records the result and export path. This harness is never compiled into Kapchagi.

The native plugin is in `ios/App/App/Kapchagi/`. `SceneDelegate` must instantiate `KapchagiViewController` so the PhotoKit bridge is registered. Native permission and export tests must be run in the iOS app; `npm run mobile:dev` provides only a browser design preview.

Verified on December 7, 2026: five selection tests, actual Vision model checks on coastal/picnic/test-paper images, timeline tests, TypeScript, mobile lint, simulator and signed-device builds. The native renderer exported all 102 synthetic inputs in a 60-second 720 × 1280, 30 fps H.264/AAC montage with music and four-photo grids. Physical-device selection quality and large iCloud library performance still need testing with real user libraries.

The updated build was installed and launched on the paired iPhone 17 Pro Max. A DEBUG-only `--check-vision` launch checks bundled samples through the same thumbnail normalization and Vision analysis used by the library, without accessing personal photos. The physical phone kept the coast (score 63) and picnic with three people (score 71), and rejected the rendered test paper as a document/utility image. Results are written to `Library/Application Support/Kapchagi/vision-check.json`. Normal launches do not run this check; it is absent from release builds.

Test-environment limitation: this Mac's iOS 18.2 simulator returned constant, invalid classification/aesthetics outputs, even with CPU inference. Its renderer test passed, but use the physical-device check or macOS Vision tests for model verification. Simulator scores are not evidence of real selection quality. Repository-wide lint also has two existing `no-html-link-for-pages` errors in `app/google-photos/page.tsx`; mobile source lint passes.

Transition pass verified December 7, 2026: 100 intermediate compositor frames passed in portrait/landscape and both motion directions. The full native integration harness exported 102 inputs into a 60-second 720 × 1280, 30 fps H.264/AAC video with the new effects and audible music. The signed app was updated and launched on the paired iPhone. `mobile/build/Kapchagi-transition-preview.mp4` is a 16.4-second visual sample using frames from the supplied Starry Night video and the supplied arranged song; its holds are for comparing effects, not a finished music edit. `mobile/scripts/transition-preview.swift` uses the same compositor as the phone.

The memory-selection regression suite covers passive portraits, lectures with crowds, smiling presenters, classroom friends, graduation, football games, desk scenes, dress-up, performances and scenic portraits. Real-model checks still use bundled coast/picnic samples and a rendered test paper; the user-reported rejected photos were not available as labeled test fixtures. No exact accuracy percentage is claimed.

Selection-v2 validation on December 7, 2026: seven JavaScript selection tests, Swift content/model regressions, TypeScript, mobile lint and the signed iPhone build passed. The update was installed on the paired iPhone. Its bundled-image check returned version 2 for every fixture: coast kept (60), picnic kept (51), test paper rejected (document). Normal app launch was restored after the check; no personal library scan was run by the developer harness.

## Photo review and trip labels

- **Review photos** opens a chronological grid. **Remove** affects only this recap, with **Undo** for the most recent removal; it never deletes an Apple Photos asset. Removals persist through refresh and duration changes.
- **Add photos** opens the system multiselect picker. Explicit additions bypass subjective image scoring and the camera-EXIF requirement, while still excluding screenshots, screen recordings, hidden assets and files outside January 1, 2026 through today. Manual thumbnails use a separate cache so an override cannot leak into automatic selection. Limited Photos access may require allowing an additional selected asset in Settings.
- Manual additions are retained through refresh, length changes, draft save/restore and export. The total renderer limit is 180 items. Increasing the count at a short duration makes the montage faster; the timeline keeps every selected image with positive shot durations.
- Capture dates and available city names appear in preview and export. Saved photo GPS is reverse geocoded through Apple; missing location is never inferred from the image. Time zones from the returned place are used to compute the photo’s local day. Without GPS, the device time zone is the date fallback.
- **Dates & places → Edit trips → Add trip or event** lets users name a trip (e.g. Oregon), give its inclusive date range, and edit/remove that label. Overlapping trip ranges and invalid dates are rejected. **Show in video** controls all date/place overlays. Four-photo grids never cross label boundaries.

Validated with ten selection/editing tests, transition/timeline tests, TypeScript, mobile lint, native builds, a 375px phone/landscape UI check, and the native photo picker. In the isolated simulator, three explicit additions persisted and the selected screenshot was skipped. A full 102-item export verified the manual-EXIF override, cache separation, and Oregon/San Francisco/New York labels burned into a 60-second H.264/AAC video. These were synthetic test trips, not the user’s real travel history. Live geocoding checks returned the expected cities and time zones for public city-center coordinates in San Francisco, Portland and New York.

The photo-review/trip-label update was installed and launched on the paired iPhone 17 Pro Max on December 7, 2026. Existing drafts can use the new controls immediately; regenerate the video after editing photos or labels.
