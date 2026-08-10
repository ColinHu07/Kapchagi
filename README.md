# Yearloom

Yearloom is a privacy-first personal yearbook app. It analyzes a year of photos
and videos in the browser, groups moments into chapters, and creates an editable
storyboard for a landscape film and vertical social cut.

## What works

- Local photo and video import, including folder selection where supported
- EXIF capture date, location, camera, dimensions, duration, and orientation
- Worker-based duplicate detection, quality scoring, tags, and event grouping
- Automatic chapter and caption generation with diversity across the year
- Editable, reorderable, lockable storyboard with audio and crop controls
- Device-local draft persistence using IndexedDB
- Google Photos Picker session proxy, ready for a user OAuth token
- Selected-only R2 upload tickets, D1 render records, SSE progress, and deletion
- Responsive landscape and portrait preview modes

The deployed Sites build uses platform identity headers for saved cloud actions.
The full local media catalog and analysis manifest remain on the user's device.

## Local development

Requires Node.js 22.13 or newer.

```bash
npm install
npm run dev
```

Create `.env` from `.env.example` only when testing the Google Photos Picker.

## Validation

```bash
npm run build
node --test tests/rendered-html.test.mjs
npm run db:generate
```

Generated D1 migrations are stored in `drizzle/`. Logical database and object
storage bindings are declared in `.openai/hosting.json`.
