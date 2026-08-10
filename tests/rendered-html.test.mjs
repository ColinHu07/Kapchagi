import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render(pathname = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${pathname}`, {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
      DB: null,
      MEDIA: null,
    },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the finished Yearloom product", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Yearloom — Your year, felt again<\/title>/i);
  assert.match(html, /A whole year\./i);
  assert.match(html, /One living story\./i);
  assert.match(html, /Analyzed on this device/i);
  assert.match(html, /Explore a sample year/i);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton|Starter Project/i);
});

test("keeps privacy-sensitive contracts explicit", async () => {
  const [types, uploader, renderer, hosting, packageJson] = await Promise.all([
    readFile(new URL("../app/lib/types.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/uploads/presign/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/render-jobs/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../.openai/hosting.json", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);

  assert.match(types, /interface LocalAssetManifest/);
  assert.match(types, /interface StoryBeat/);
  assert.match(types, /interface RenderJob/);
  assert.match(uploader, /24 \* 60 \* 60 \* 1000/);
  assert.match(renderer, /approvedUploadIds/);
  assert.match(hosting, /"d1": "DB"/);
  assert.match(hosting, /"r2": "MEDIA"/);
  assert.match(packageJson, /"name": "yearloom"/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
});
