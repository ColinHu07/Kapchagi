# Home-screen scenery film

The silent 24-second loop uses 48 licensed scenery photographs: Shanghai, Seoul, Tokyo, New York, Los Angeles, Bern, Paris, Singapore, Sydney and Mexico City, alongside Asian landscapes, Swiss mountains and lakes, plants, flowers, and fireworks. No personal recap photos appear in these assets. Thirty-two unique tiles are visible at once; crossfades only introduce a photo that is not already on screen. The schedule retraces its swaps to return seamlessly to its initial arrangement.

`2026-world-motion.webp` is the automatic animation. It uses an image element so iOS cannot add a video play overlay. The picture element selects `2026-world.webp` for reduced motion. `2026-mask.svg` clips both to the numerals, allowing the page background to show through. `2026-world.mp4` is the source film. New filenames prevent reuse of cached personal-photo assets.

Photo sources, authors and licenses are listed in [CREDITS.md](CREDITS.md) and the machine-readable [scenery-sources.json](scenery-sources.json). The resulting media is CC BY-SA 4.0; this does not change the application's code license. Source images were visually reviewed and checked for duplicates.

The downloaded originals, resized render inputs and plan live in ignored `outputs/scenery-hero/`. The public source manifest allows the inputs to be downloaded again without any private photo library. `scripts/mosaic-plan.mjs` produces the unique-image schedule; `scripts/render-year-hero.swift` renders a JSON plan with an ordered `files` array. Crop the renderer's 1440×900 output to `1320:600:60:150`, encode H.264 at 24 fps, and encode the animation at 12 fps and 880×400. The static poster is the first full-resolution frame.
