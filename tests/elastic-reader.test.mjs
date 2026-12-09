/** Check staged production reader logic without a running Obsidian vault. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";

const root = new URL("../", import.meta.url);
const {relativeInput} = JSON.parse(await readFile(new URL("dist-web/build-input.json", root), "utf8"));
const result = await build({stdin: {resolveDir: fileURLToPath(new URL(relativeInput, root)), contents: `
  export {preparePublishedElastic, elasticPublicationWindow, publicationPins} from "./src/web/elasticPublication";
  export {publicationAddress, readPublicationAddress} from "./src/web/navigation";
  export {readPublication} from "./src/web/publication";
  export {publicationScene} from "./src/web/scene";
`}, bundle: true, platform: "node", format: "esm", write: false});
const {preparePublishedElastic, elasticPublicationWindow, publicationPins, publicationAddress, readPublicationAddress, readPublication, publicationScene} =
  await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

const entry = "10000000-0000-4000-8000-000000000001";
const neighbor = "10000000-0000-4000-8000-000000000002";
const outside = "10000000-0000-4000-8000-000000000003";
const canvas = {id: "30000000-0000-4000-8000-000000000001", title: "Research map", entry: "a", cards: [
  {id: "a", node: entry, x: 150, y: 100, width: 100, height: 40},
  {id: "b", node: neighbor, x: 450, y: 100, width: 110, height: 44},
], edges: [{id: "link", from: "a", to: "b", label: "Reviewed connection", toEnd: "arrow"}]};
const publication = readPublication({version: 2, runtimeVersion: "0.7.0", id: "20000000-0000-4000-8000-000000000001",
  title: "Test publication", entry, fullText: false, resources: [], relations: [], canvases: [canvas],
  nodes: [entry, neighbor, outside].map((id, index) => ({id, title: `Page ${index}`, kind: "url", url: `https://example.test/${index}`}))});

test("published Elastic cards and their connectors keep authored geometry when attention changes", () => {
  const elastic = preparePublishedElastic(publication.manifest.canvases[0]);
  for (const id of [entry, neighbor]) {
    const scene = publicationScene(publication, id, true, "elastic", undefined, false, undefined, elastic);
    assert.deepEqual(scene.cardById.get("a").bounds, {x: 150, y: 100, width: 100, height: 40});
    assert.deepEqual(scene.cardById.get("b").bounds, {x: 450, y: 100, width: 110, height: 44});
    assert.equal(scene.cards.find(card => card.center).node.id, id);
    assert.equal(scene.edges[0].route.d, "M 200 100 L 395 100");
    assert.equal(scene.edges[0].endHead, "arrow");
    assert.equal(scene.edges[0].label, "Reviewed connection");
    assert.equal(scene.strips.size, 0);
    assert.equal(scene.cards[0].branch, undefined);
  }
});

test("hosted and offline public note links retain the named canvas only for its members", () => {
  for (const base of [new URL("https://example.test/reader/index.html"), new URL("file:///local/publication.html")]) {
    const preferences = {view: "elastic", canvas: canvas.id};
    const memberLink = publicationAddress(base, {id: neighbor, canvas: preferences});
    assert.deepEqual(readPublicationAddress(memberLink.href, base, publication).location.canvas, preferences);
    const outsideLink = publicationAddress(base, {id: outside, canvas: preferences});
    const destination = readPublicationAddress(outsideLink.href, base, publication).location;
    assert.equal(destination.id, outside);
    assert.equal(destination.canvas.view, "compass");
    assert.equal(destination.canvas.canvas, undefined);
  }
});

test("published canvas pins occupy their saved slots alongside note pins", () => {
  const second = {...canvas, id: "30000000-0000-4000-8000-000000000002", title: "Field notes"};
  const pins = [neighbor, outside];
  const noteOnly = readPublication({...publication.manifest, pins});
  assert.deepEqual(publicationPins(noteOnly), [{id: neighbor}, {id: outside}]);
  assert.deepEqual(publicationPins(publication), [], "Publishing a canvas does not pin it by default");
  const mixed = readPublication({...publication.manifest, pins, canvases: [canvas, second],
    canvasPins: [{id: canvas.id, position: 3}, {id: second.id, position: 1}]});
  const [firstCanvas, secondCanvas] = mixed.manifest.canvases;
  assert.deepEqual(publicationPins(mixed), [{id: neighbor}, {pinnedCanvas: secondCanvas}, {id: outside}, {pinnedCanvas: firstCanvas}]);
  const canvasOnly = readPublication({...publication.manifest, canvasPins: [{id: canvas.id, position: 0}]});
  assert.deepEqual(publicationPins(canvasOnly), [{pinnedCanvas: canvasOnly.manifest.canvases[0]}]);
});

test("the spatial window stays unchanged during local pans and advances across a tile", () => {
  const first = elasticPublicationWindow({x: 46, y: 35, scale: 1}, 960, 600);
  assert.deepEqual(elasticPublicationWindow({x: 48, y: 36, scale: 1}, 960, 600), first);
  const next = elasticPublicationWindow({x: 420, y: 36, scale: 1}, 960, 600);
  assert(next.x < first.x);
  assert.equal(next.y, first.y);
});
