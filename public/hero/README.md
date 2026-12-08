# Home-screen photo film

The silent loop uses 72 distinct images from the owner's saved iPhone recap (48 photos and 24 video stills). Thirty-two unique tiles are displayed at once. Crossfades only bring in an image that is not on screen, and the schedule returns to the initial arrangement for a seamless loop. Source files were checked for exact and near duplicates.

`2026-motion.webp` is the automatic 30-second animation. The home screen uses an animated image rather than a media player, so iOS cannot add a center play overlay. The picture element selects the static `2026.webp` for reduced-motion preferences. `2026-mask.svg` clips both to the numerals so the page background shows through. The MP4 is retained as the source film.

Private recap data and source previews remain in ignored local `outputs/2026-hero/`. Only the finished animation, source film, poster and vector mask are bundled. The existing hosted site remains owner-private. The renderer and scheduling tests are in `scripts/` in the app workspace.
