/** Verify the standalone reader package consumed by the Obsidian exporter. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

test("the CDN and packaged reader preserve their public entries and offline resources", async () => {
  const build = JSON.parse(await read("dist-web/build-input.json"));
  const {readRuntimePack} = await import(new URL(`${build.relativeInput}/src/application/publish/runtimePack.ts`, root));
  const published = JSON.parse(await read("dist-web/npm/package.json"));
  const manifest = JSON.parse(await read("package.json"));
  const digest = async bytes => createHash("sha256").update(bytes).digest("hex");
  assert.equal(published.name, manifest.name);
  assert.equal(published.version, manifest.version);
  assert.equal(published.exports["./cdn.js"], "./cdn.js");
  assert.equal(published.exports["./runtime-pack.json"], "./runtime-pack.json");
  assert.equal(await read("dist-web/npm/runtime-pack.json"), await read(`dist-web/kplex-web-runtime-${build.version}.json`));
  const pack = await readRuntimePack(JSON.parse(await read("dist-web/npm/runtime-pack.json")), digest);
  assert.equal(pack.offlineFolder, true);
  assert.equal(pack.canvasDefaults, true);
  assert.equal(pack.elasticCanvases, true);
  assert.equal(pack.canvasPins, true);
  for (const {path, text} of pack.files) {
    assert.equal(await read("dist-web/npm/" + path.replace(/^runtime\//, "")), text);
  }
  const notice = await read("dist-web/npm/LICENSES/Source.txt");
  assert(notice.includes("https://github.com/zsviczian/kplex-web"));
  assert(notice.includes("https://github.com/zsviczian/kplex/tree/" + build.sharedRevision));
  assert((await read("dist-web/npm/cdn.js")).length > 1000);
});
