/** Check staged production reader logic without a running Obsidian vault. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";

const root = new URL("../", import.meta.url);
const {relativeInput} = JSON.parse(await readFile(new URL("dist-web/build-input.json", root), "utf8"));
const result = await build({stdin: {resolveDir: fileURLToPath(new URL(relativeInput, root)), contents: `
  export {preparePublishedElastic, elasticPublicationWindow, publicationPins, initialPublishedElastic,
    expandPublishedElastic, hidePublishedElastic, movePublishedElastic, resizePublishedElastic, togglePublishedText} from "./src/web/elasticPublication";
  export {publicationAddress, readPublicationAddress} from "./src/web/navigation";
  export {readPublication} from "./src/web/publication";
  export {publicationScene} from "./src/web/scene";
  export {elasticResizeDirections, resizedElasticBounds} from "./src/web/elasticDrag";
`}, bundle: true, platform: "node", format: "esm", write: false});
const {preparePublishedElastic, elasticPublicationWindow, publicationPins, initialPublishedElastic,
  expandPublishedElastic, hidePublishedElastic, movePublishedElastic, resizePublishedElastic, togglePublishedText,
  elasticResizeDirections, resizedElasticBounds, publicationAddress, readPublicationAddress, readPublication, publicationScene} =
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
  const elastic = preparePublishedElastic(publication.manifest.canvases[0], publication);
  for (const id of [entry, neighbor]) {
    const scene = publicationScene(publication, id, true, "elastic", undefined, false, undefined, elastic);
    assert.deepEqual(scene.cardById.get("a").bounds, {x: 150, y: 100, width: 112, height: 28});
    assert.deepEqual(scene.cardById.get("b").bounds, {x: 450, y: 100, width: 112, height: 28});
    assert.equal(scene.cards.find(card => card.center).node.id, id);
    assert.equal(scene.edges[0].route.d, "M 206 100 L 394 100");
    assert.equal(scene.edges[0].endHead, "arrow");
    assert.equal(scene.edges[0].label, "Reviewed connection");
    assert.equal(scene.strips.size, 0);
    assert.equal(scene.cards[0].branch, undefined);
  }
});

test("reader edits move, hide and expand only the local document through reviewed relationships", () => {
  const withRelations = readPublication({...publication.manifest, relations: [
    {source: entry, target: neighbor, role: "child", relationType: 1, direction: null},
    {source: entry, target: outside, role: "child", relationType: 1, direction: null},
  ]});
  const initial = initialPublishedElastic(canvas);
  const moved = movePublishedElastic(initial, new Map([["b", {x: 545, y: -70}]]));
  const hidden = hidePublishedElastic(moved, "b");
  assert.equal(preparePublishedElastic(canvas, withRelations, hidden).document.members.has("b"), false);
  const restored = expandPublishedElastic(withRelations, hidden, "a");
  const scene = publicationScene(withRelations, entry, true, "elastic", undefined, false, undefined,
    preparePublishedElastic(canvas, withRelations, restored));
  assert.deepEqual(restored.document.members.get("b").position, {x: 545, y: -70});
  assert(scene.cards.some(card => card.node.id === outside));
  assert(scene.edges.some(edge => edge.target === `reader-${outside}`));
  assert.deepEqual(initial.document.members.get("b").position, {x: 450, y: 100});
  assert.equal(initial.document.members.size, 2);
});

test("canvas-only text keeps its authored shape and connectors without a reader note identity", () => {
  const text = {id: "comment", html: "<p><strong>Comment</strong></p>", x: 260, y: 80, width: 280, height: 190};
  const mixed = {...canvas, cards: [...canvas.cards, text], edges: [...canvas.edges, {id: "comment-edge", from: text.id, to: "a"}]};
  const reviewed = readPublication({...publication.manifest, canvases: [mixed]});
  const canvasWithText = reviewed.manifest.canvases[0];
  const edits = movePublishedElastic(initialPublishedElastic(canvasWithText), new Map([[text.id, {x: 400, y: 45}]]));
  const elastic = preparePublishedElastic(canvasWithText, reviewed, edits);
  const scene = publicationScene(reviewed, entry, true, "elastic", undefined, false, undefined, elastic);
  assert.equal(scene.cardById.get(text.id).node, undefined);
  assert.deepEqual(scene.cardById.get(text.id).bounds, {x: 400, y: 45, width: 280, height: 190});
  assert.ok(scene.edges.some(edge => edge.id === "comment-edge"));
  const hidden = preparePublishedElastic(canvasWithText, reviewed, hidePublishedElastic(edits, text.id));
  assert.equal(hidden.document.members.has(text.id), false);
  assert.equal(reviewed.nodes.size, publication.nodes.size);
  const textOnly = {...mixed, entry: text.id, cards: [text], edges: []};
  const textPublication = readPublication({...publication.manifest, canvases: [textOnly]});
  const location = {id: entry, canvas: {view: "elastic", canvas: textOnly.id}};
  const base = new URL("file:///local/publication.html");
  assert.deepEqual(readPublicationAddress(publicationAddress(base, location).href, base, textPublication).location.canvas, location.canvas);
});

test("saved semantic cross-links follow the toggle and can become discovery connections", () => {
  const withCrossLink = readPublication({...publication.manifest, relations: [
    {source: entry, target: neighbor, role: "child", relationType: 1, direction: 1, definition: "Reviewed connection"},
  ], canvases: [{...canvas, edges: [{...canvas.edges[0], role: "child", crossLink: true, style: {stroke: "#aabbcc"}}]}]});
  const authored = withCrossLink.manifest.canvases[0];
  const sceneFor = (edits, show) => publicationScene(withCrossLink, entry, true, "elastic", undefined, show, undefined,
    preparePublishedElastic(authored, withCrossLink, edits));
  const initial = initialPublishedElastic(authored);
  assert.equal(sceneFor(initial, false).edges.length, 0);
  assert.deepEqual(sceneFor(initial, true).edges.map(({crossLink, stroke}) => [crossLink, stroke]), [[true, "#aabbcc"]]);
  const expanded = expandPublishedElastic(withCrossLink, hidePublishedElastic(initial, "b"), "a");
  assert.deepEqual(sceneFor(expanded, false).edges.map(({source, target, crossLink}) => [source, target, crossLink]), [["a", "b", false]]);
});

test("resizing preserves opposite edges and uses the committed bounds for routing and fit", () => {
  const initial = initialPublishedElastic(canvas);
  const start = {x: 150, y: 100, width: 112, height: 28};
  const next = resizedElasticBounds(start, {x: -50, y: -30}, elasticResizeDirections.nw, false);
  assert.deepEqual(next, {x: 125, y: 85, width: 162, height: 58});
  assert.equal(resizePublishedElastic(initial, "a", start, start), initial);
  const resized = resizePublishedElastic(initial, "a", start, next);
  const elastic = preparePublishedElastic(canvas, publication, resized);
  const scene = publicationScene(publication, entry, true, "elastic", undefined, false, undefined, elastic);
  assert.deepEqual(scene.cardById.get("a").bounds, next);
  assert.deepEqual(elastic.bounds, {x: 44, y: 56, width: 462, height: 58});
  assert.deepEqual(elastic.spatial.within({x: 44, y: 56, width: 1, height: 1}), ["a"]);
  const widened = resizePublishedElastic(initial, "a", start,
    resizedElasticBounds(start, {x: 50, y: 0}, elasticResizeDirections.e, false));
  const routed = publicationScene(publication, entry, true, "elastic", undefined, false, undefined,
    preparePublishedElastic(canvas, publication, widened));
  assert.equal(routed.edges[0].route.d, "M 256 100 L 394 100");
  assert.deepEqual(initial.document.members.get("a").position, {x: 150, y: 100});
  assert.equal(initial.cardSizes.size, 0);
});

test("text card resizing respects folding and keeps the expanded size across fold toggles", () => {
  const text = {id: "comment", html: "<p>Public note</p>", x: 300, y: -200, width: 260, height: 160,
    fold: {height: 40, folded: false}};
  const annotated = {...canvas, cards: [...canvas.cards, text]};
  const initial = initialPublishedElastic(annotated);
  const next = resizedElasticBounds(text, {x: -1000, y: -1000}, elasticResizeDirections.se, true);
  assert.deepEqual(next, {x: 234, y: -232, width: 128, height: 96});
  const resized = resizePublishedElastic(initial, text.id, text, next);
  const folded = togglePublishedText(resized, text.id);
  assert.equal(resizePublishedElastic(folded, text.id, text, next), folded);
  assert.equal(preparePublishedElastic(annotated, publication, folded).document.members.get(text.id).textCard.height, 40);
  const unfolded = preparePublishedElastic(annotated, publication, togglePublishedText(folded, text.id));
  assert.deepEqual(unfolded.document.members.get(text.id).textCard, {markdown: "", width: 128, height: 96});
  assert.equal(initial.document.members.get(text.id).textCard.height, 160);
});

test("hosted and offline public note links retain the named canvas only for its members", () => {
  for (const address of ["https://example.test/reader/index.html", "file:///local/publication.html", "content://provider/document/7"]) {
    const base = new URL(address);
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

test("content-provider addresses keep their original path and query when setting a note fragment", () => {
  const base = new URL("content://provider/document/7?type=html");
  const link = publicationAddress(base, {id: neighbor, fragment: "h-map"});
  assert.equal(link.href, `${base.href}#node=${neighbor}&fragment=h-map`);
  assert.equal(readPublicationAddress(link.href, base, publication).location.id, neighbor);
  assert.equal(readPublicationAddress(link.href.replace("//provider/", "//elsewhere/"), base, publication), undefined);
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
