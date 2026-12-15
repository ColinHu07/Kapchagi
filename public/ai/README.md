# Browser photo selection

Kapchagi runs [Xenova/clip-vit-base-patch32](https://huggingface.co/Xenova/clip-vit-base-patch32)
(MIT license), revision `6b7c523703ae26e39be4b03774966f8571c7f523`, using
the quantized vision weights in a single Web Worker. The worker verifies the
pinned file by SHA-256 and runs the fixed ViT-B/32 graph in
`app/lib/clip-encoder.ts`. The graph reuses one 96 MiB heap. Update the tensor
mapping and digest together when changing model revisions. The SIMD code is
built from `scripts/clip-kernel.c` using the command in that file. Rebuild it
and run `node --test tests/memory.test.mjs` after kernel changes.

`moments-v1.json` contains normalized text features for the scene descriptions in
`scripts/visual-prompts.json`. Regenerate with Node 24:

```sh
node scripts/build-visual-prompts.mjs
```

The prompt bank contains no user images or personal data. Model files are downloaded
from Hugging Face. The site serves the small SIMD kernel. Image pixels remain in the
browser. Browser storage caches model files and versioned whole-image features;
it does not identify people or build face profiles.

This is a scene-similarity model, not a measure of personal meaning or a reliable
emotion detector. Manual review is part of the workflow. New scans start with the saved poster, usually
at 50% of a video. When the poster is blank or shows empty ground, alternate
frames are checked. At most one usable frame goes through the model per clip.
The editor and export use the selected position in the original movie. Longer edits can include a close match to a neutral label when another strong shot nearby supports the same event. Re-encoded copies are compared across dates. Saved features can be scored against updated descriptions without rerunning the image encoder.
For longer recaps, **Find more clips** checks alternate frames of skipped videos one movie at a time. It preserves manual choices and only adds a clip if a new frame passes the standard quality and duplicate checks.
