# Kapchagi

## Website highlights

Google Photos and local imports use a browser-local CLIP model to find visual
highlights: friends, celebrations, activities, outings, animals, and scenery.
The selector screens for documents, everyday objects, empty ground, promotional
images and screen captures. It checks filenames, common display dimensions
and image content. Cropped or renamed screenshots can still slip through. Near-duplicate grouping is stricter within the
same moment and more conservative across different days. Camera metadata and a
2026 calendar-year filter run first, without relying on the server clock. The
recap covers January 1 to the latest photo in the imported selection. The model
cannot know what a moment means to you: **Review
photos** lets you include or remove anything without deleting originals.

The first analysis downloads about 90 MB. Later runs reuse the browser cache
when available. A single worker uses a fixed 96 MiB WebAssembly heap for CLIP.
The rest of the browser, download buffers, and media decoding use additional
memory. Pause or switch tabs to stop analysis. Choose **Find highlights** to
continue from saved results. No paid ChatGPT plan or AI API key is needed,
and photo pixels are not sent to a model server. Slow devices and very large
imports take longer. Imported media is stored in browser IndexedDB; only small
320–448px thumbnails and a single detailed preview are kept for display.
Analysis checks the saved poster for each video first. A blank or ground-only
poster triggers a check for a better frame. A usable midpoint can still miss
action elsewhere in the clip. To reduce sustained CPU load, large scans yield
between model runs. The first scan may take longer. Completed assessments are
saved in batches and reused when the same file is picked again. Opening a
draft skips a new scan. A visible clip plays its muted selection twice, then
waits for manual replay. Switching clips releases the previous video. Google
imports save each file locally and checkpoint the draft every 24 items or
after five seconds on the next completed item. They can resume while the
Google selection is valid. Individual web downloads are limited to 64 MB. Up to two transfers run together with at most one clip. The importer decodes one file at a time. If a clip fails, the importer tries a still frame for manual review. Automatic picks skip these stills. When AI stalls, only completed assessments and manual picks are kept. Find highlights resumes analysis.
Import details separate the original selection, metadata filters, downloaded
files, failed files, and pending files. Missing camera tags alone do not disqualify Google Photos images.
Google still requires explicitly selecting photos in its picker (up to 2,000 per
selection). On desktop, click the first and Shift-click the last photo in a range.

Recap lengths target up to 51, 102, or 153 highlights for 30, 60, or 90 seconds;
weak photos never fill a quota. Choices stay chronological and favor different
dates. A playable clip gets priority over a similar still and more time in a
mixed recap. The preview and export use the same selected moment and adjust
cut lengths to fit the music. Existing drafts reuse saved whole-image features
when the scene descriptions change. Manual choices survive reselection. Export includes every reviewed photo,
with at most three source scenes open at once. Canvas drawing is capped at
30 frames per second. Longer recaps open with a 2026 reveal and use occasional
zoom, whip and split transitions. Keep the export tab visible until Save video
appears. On browsers with Web Locks, only one tab can run a media job at a time.

Use `npm run build && npm run start` to check the production worker. Validate with
`node --test tests/visual-highlights.test.mjs` on Node 24. Model provenance and
prompt regeneration are documented in [public/ai/README.md](public/ai/README.md).

## iPhone app

The installed iPhone app is in `mobile/`. It uses PhotoKit to select highlights
from the Apple Photos library, starting January 1, 2026, and renders MP4 recaps
on the phone. See [mobile setup and behavior](mobile/README.md).

```sh
npm run mobile:sync
npm run mobile:open
```

## Desktop scrapbook app

The working local desktop app is in `desktop/`. Double-click **Open Kapchagi.command**
in this folder, or run:

```bash
npm install
npm run desktop
```

Use Node 22.13+ (24 recommended) for installation. FFmpeg and ffprobe must be installed
and available on PATH; on macOS, Homebrew's `/opt/homebrew/bin` is also detected.
The desktop build uses Electron's bundled Node runtime.

The desktop app provides:

- Native file and folder import, Takeout sidecar dates, exact duplicate detection,
  and Google Photos Picker import after one-time developer configuration.
- ChatGPT OAuth with PKCE, validated identity tokens, refresh, encrypted local
  credential storage, and account-specific model discovery. AI requests send
  preview images, filenames and dates from every eligible memory in batches of up to 48 to the public Responses API.
- An explicit **Local edit** mode that works without accounts or network requests.
- An original synthesized default instrumental, custom audio selection, beat
  detection, and relaxed 3–7 second scene pacing with suitable cuts aligned to music.
- Real 1280×720 H.264/AAC MP4 rendering with paper frames, tape, captions, soft
  transitions, and optional original video audio with music ducking.
- Caption edits, media swaps, soundtrack changes, re-rendering, MP4 save, cancellation,
  and device-local draft restoration. Unrendered changes disable export.

### Account setup

Google needs a Cloud project with **Photos Picker API** enabled, a configured OAuth
consent screen, the `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`
scope, and an OAuth client of type **Desktop app**. Add test users while in testing
mode. Enter its client ID and supplied client secret in Kapchagi Settings. No
Google developer credentials are included in this repository. This configuration
is for the app developer; users subsequently sign in and select their own media.
Public distribution needs Google's applicable verification process.

ChatGPT uses OpenAI's documented dynamic registration for local personal / open-source
apps. Users must separately authorize ChatGPT plan usage. Commercial or remotely
hosted distribution requires the appropriate OpenAI partner access. Login does not
provide conversations, memories, or connected Google credentials. No user's tokens
are read from Codex or other applications. Live OAuth and inference require user
authorization and are not covered by the offline test suite.

Documentation: [OpenAI sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in),
[Responses contract](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference),
[Google Photos setup](https://developers.google.com/photos/picker/guides/get-started-picker).

### Desktop validation

```bash
npm run desktop:test
npm run desktop:build
node desktop/tests/ui-smoke.mjs
```

Core tests exercise timing, audio beat detection, OAuth callback rejection, incomplete
AI streams, cancellation, and an actual FFmpeg movie with original audio. The native
UI smoke test checks imports, generation, playback, edits, export, music replacement,
reopening drafts, and private media access. It writes screenshots and a sample film
under ignored `outputs/desktop-qa/`. Test media is synthetic; it does not connect accounts.

Local project data and encrypted connections retain the legacy Yearloom
user-data directory (on macOS, `~/Library/Application Support/Yearloom`). Original
local files are only read. Clearing a project removes app caches, downloaded Google
copies and draft movies; exported movies and original local files are retained.

This is a runnable local prototype, not a signed installer. FFmpeg is currently a
system dependency. Google/ChatGPT live sign-in still requires configuration/consent.

## Web app

The web app uses the same handwritten paper design as the desktop, with responsive layouts for phones and computers. The visual reference is [Rumah Jaime](https://rumahjaime.com). The layout uses locally served Kalam and Gaegu fonts, muted brown ink, and gentle reveal transitions. Motion stops when reduced motion is requested.

- Import camera photos and videos from January 1, 2026 to the latest capture date. Google Photos imports include images without camera tags for visual screening. Local imports still require camera metadata.
- Review highlights across the imported range, crop photos, add optional captions, and remove scenes.
- Choose a song or the bundled original instrumental. Preview its audio before rendering. Choose **Full song** for longer uploads. The web editor recognizes the supplied original MP3 locally and defaults to **Recap · 2:14**, blending the second chorus into the original final chorus. **Full song · 3:29** keeps all verses. Shorter presets still offer **Intro to final chorus**. Longer edits allow up to 110 picks at 2:14 or 171 at 3:29, with longer holds for moving clips. Selection stops when distinct suitable moments run out. The audio stays on the device. The 60-second preset can keep up to eight extra bars for a marked chorus. Turn off **Keep the song’s ending** for a strict limit.
- The planner adapts scene lengths to each set of photos and clips. The 2:14 arrangement has measured vocal cues in seconds alongside the beat grid. When enough shots are available, each three-word chorus run gets three consecutive picture changes, with one final hold as the instruments fall away. Importing the matching standalone MP3 uses the same cues. A chorus cue increases cut density and can launch a sliding strip of wide photos. Other recordings use their own beat detection or an embedded ID3v2.4 `KAPCHAGI_GRID` tag such as `128,0.05625,8,81,97,113,129,141,145;lift=81` (BPM, offset in seconds, beat indices and the optional chorus beat).
- Export an actual 720p video entirely in the browser, with a small camera movement, dissolves, and cuts aligned to a detected musical pulse when available. Export uses MP4 where supported, otherwise WebM. Keep the tab open during the real-time render.
- Draft edits are stored in IndexedDB. New imports include locally cached media and reopen without reselecting originals, unless browser storage has been cleared. Older metadata-only drafts require one reimport. Sample projects never replace a saved personal draft.
- The web interface uses local visual AI selection with chronological pacing. The desktop app keeps its separate ChatGPT integration.

Google Photos web import uses the official Picker API and a separate Web application OAuth client. Each signed-in user has their own encrypted connection, bound to the Site user ID. Google access/refresh tokens stay server-side in D1, encrypted with AES-256-GCM. Picker sessions are checked against the user and connection version; media requests require encrypted, expiring tickets. Media bytes are streamed into the browser, not persisted in server object storage. Only the photos explicitly selected in Google's picker are available; full-library background access is not supported.

The developer configures `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_ENCRYPTION_KEY` (random 32-byte base64url key) and `GOOGLE_REDIRECT_URI` through Sites environment variables. Register exactly `https://kapchagi.colin-hu2007.chatgpt.site/api/google-photos/callback` with the Google Web client, enable Photos Picker API, and keep test users on the Google consent screen while in testing mode. End users only sign in and choose photos. No developer credentials or desktop tokens are included in source. Google consent can be cancelled, connections can be removed, and expired authorization requests a fresh connection.

Use `node --test tests/import-recovery.test.mjs tests/google-photos.test.mjs` after the build to run the isolated OAuth/picker integration checks with synthetic users and a SQLite D1 adapter.

### Development and checks

Requires Node.js 22.13 or newer (Node 24 recommended).

```sh
npm install
npm run dev
npm run build
node --test tests/rendered-html.test.mjs
npm run desktop:build
node desktop/tests/ui-smoke.mjs
```

The Site retains its existing owner-only audience. `.openai/hosting.json` contains the Site identity and the legacy D1/R2 bindings. Sample photo credits and font licenses are bundled in `public/sample/` and `public/fonts/`.

The launcher is **Open Kapchagi.command**. Legacy local storage, IPC keys, and the internal macOS keychain identity are intentionally retained so the rename does not reset projects or encrypted connections.
