/** Adapt reviewed wire cards to the existing Elastic Canvas View API without authoring state. */
import {nodeId, type NodeId} from "../core/graph/model";
import {LinkDirection} from "../core/graph/relations";
import type {PublishedElasticCanvas, PublishedElasticCard, PublishedElasticEdge} from "../core/plex/publication";
import type {ViewPoint, ViewRect} from "../core/plex/views/contracts";
import {createElasticDocument, type ElasticDocument, type ElasticMember} from "../core/plex/views/elastic/document";
import type {Publication} from "./publication";

export type ReaderElasticCanvas = Readonly<{
  document: ElasticDocument;
  cards: ReadonlyMap<string, PublishedElasticCard>;
  entry: string;
  bounds: ViewRect;
}>;

export type PublicationPin = Readonly<{id: NodeId}> | Readonly<{pinnedCanvas: PublishedElasticCanvas}>;

/** Restore the author's mixed pin order from validated node IDs and named canvas slots. */
export function publicationPins(publication: Publication): PublicationPin[] {
  const notes = publication.manifest?.pins ?? [];
  const canvasPins = publication.manifest?.canvasPins ?? [];
  const slots = new Map<number, PublishedElasticCanvas>();
  for (const {id, position} of canvasPins) {
    const pinned = publishedElasticCanvas(publication, id);
    if (pinned) slots.set(position, pinned);
  }
  let note = 0;
  return Array.from({length: notes.length + slots.size}, (_, position) => {
    const pinnedCanvas = slots.get(position);
    return pinnedCanvas ? {pinnedCanvas} : {id: nodeId(notes[note++])};
  });
}

/** Resolve only a canvas explicitly included in this publication. */
export function publishedElasticCanvas(publication: Publication, id: string | undefined): PublishedElasticCanvas | undefined {
  return id === undefined ? undefined : publication.manifest?.canvases?.find(canvas => canvas.id === id);
}

/** Choose the reader's saved starting thought without interpreting private file paths. */
export function publishedElasticEntry(canvas: PublishedElasticCanvas): NodeId {
  return nodeId(canvas.cards.find(card => card.id === canvas.entry)!.node);
}

/** Decode the selected card's authored arrow ends using the portable link direction. */
function localDirection(edge: PublishedElasticEdge): LinkDirection | null {
  if (edge.fromEnd === "arrow") return edge.toEnd === "arrow" ? LinkDirection.BOTH : LinkDirection.FROM;
  return edge.toEnd === "arrow" ? LinkDirection.TO : null;
}

/** Seed every reviewed card at its saved position and derive the whole document's fit envelope. */
export function preparePublishedElastic(canvas: PublishedElasticCanvas): ReaderElasticCanvas {
  const cards = new Map<string, PublishedElasticCard>();
  const members = new Map<string, ElasticMember>();
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const card of canvas.cards) {
    const {id, node, x, y, width = 240, height = 50} = card;
    cards.set(id, card);
    members.set(id, {id, nodeId: nodeId(node), position: {x, y}});
    left = Math.min(left, x - width / 2);
    right = Math.max(right, x + width / 2);
    top = Math.min(top, y - height / 2);
    bottom = Math.max(bottom, y + height / 2);
  }
  const document = {...createElasticDocument(), members, seeds: new Set(members.keys()),
    localEdges: new Map(canvas.edges.map(edge => [edge.id, {...edge, direction: localDirection(edge)}]))};
  return {document, cards, entry: canvas.entry, bounds: {x: left, y: top, width: right - left, height: bottom - top}};
}

/** Coarse world tiles keep the same mounted scene while the camera crosses individual pixels. */
export function elasticPublicationWindow(camera: ViewPoint & {scale: number}, width: number, height: number): ViewRect {
  const {x, y, scale} = camera;
  const tile = 2 ** Math.ceil(Math.log2(256 / scale));
  const left = Math.floor((-width / 2 - x) / scale / tile - 1) * tile;
  const top = Math.floor((-height / 2 - y) / scale / tile - 1) * tile;
  const right = Math.ceil((width / 2 - x) / scale / tile + 1) * tile;
  const bottom = Math.ceil((height / 2 - y) / scale / tile + 1) * tile;
  return {x: left, y: top, width: right - left, height: bottom - top};
}
