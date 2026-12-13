/** Adapt reviewed wire cards and session-local exploration to the shared Exploration Canvas. */
import {nodeId, type NodeId} from "../core/graph/model";
import {LinkDirection} from "../core/graph/relations";
import type {PublishedElasticCanvas, PublishedElasticEdge} from "../core/plex/publication";
import {nodeSize} from "../core/plex/nodeGeometry";
import type {ViewPoint, ViewRect} from "../core/plex/views/contracts";
import {createElasticDocument, elasticSpatialIndex, ELASTIC_LIMITS, ELASTIC_RELATION_ROLES, elasticMemberByNodeId, expandElasticFrontier,
  moveElasticMembers, updateElasticTextCardLayout, type ElasticDocument, type ElasticMember} from "../core/plex/views/elastic/document";
import {validElasticPosition, type ElasticSize, type ElasticSpatialIndex} from "../core/plex/views/elastic/spatial";
import {elasticSemanticEdgeId} from "../core/plex/views/elastic/definition";
import type {Publication} from "./publication";

export type ReaderElasticCanvas = Readonly<{
  document: ElasticDocument;
  edges: ReadonlyMap<string, PublishedElasticEdge>;
  entry: string;
  bounds: ViewRect;
  textFolds: ReaderElasticEdits["textFolds"];
  cardSizes: ReaderElasticEdits["cardSizes"];
  spatial?: ElasticSpatialIndex;
  presentation: Pick<PublishedElasticCanvas, "connectFromGates" | "curvedConnectors" | "alwaysShowGates">;
}>;

type TextFold = Readonly<{height: number; folded: boolean}>;
export type ReaderElasticEdits = Readonly<{
  document: ElasticDocument; hidden: ReadonlySet<string>; textFolds: ReadonlyMap<string, TextFold>;
  cardSizes: ReadonlyMap<string, ElasticSize>;
}>;

/** Reuse the desktop's thought measurements rather than the native Canvas preview box. */
export function publishedElasticSize(publication: Publication, node: string, label: string): ElasticSize {
  const typography = publication.manifest?.appearance?.typography;
  const style = publication.published.get(nodeId(node))?.style;
  return nodeSize(label, style?.fontSize ?? 18, {baseFontSize: typography?.baseFontSize,
    wrapNodeLabels: typography?.wrapNodeLabels ?? false, propertyFontSize: typography?.propertyFontSize ?? 10}, false,
  style?.maxLabelLength, style?.maxWidth, style?.strokeWidth);
}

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

/** Build one session-only seed with the same renderer and expansion behavior as a named canvas. */
export function temporaryPublicationCanvas(publication: Publication, node: NodeId): PublishedElasticCanvas | undefined {
  const thought = publication.nodes.get(node);
  if (!thought) return undefined;
  const entry = "reader-" + node;
  return {id: "reader-exploration", title: thought.name, entry, cards: [{id: entry, node, x: 0, y: 0}], edges: []};
}

/** Choose the reader's saved starting thought without interpreting private file paths. */
export function publishedElasticEntry(canvas: PublishedElasticCanvas, fallback: NodeId): NodeId {
  const node = canvas.cards.find(card => card.id === canvas.entry)?.node ?? canvas.cards.find(card => card.node)?.node;
  return node === undefined ? fallback : nodeId(node);
}

/** Decode the selected card's authored arrow ends using the portable link direction. */
function localDirection(edge: PublishedElasticEdge): LinkDirection | null {
  if (edge.fromEnd === "arrow") return edge.toEnd === "arrow" ? LinkDirection.BOTH : LinkDirection.FROM;
  return edge.toEnd === "arrow" ? LinkDirection.TO : null;
}

/** Start from the author's reviewed cards with no private file or storage capability. */
export function initialPublishedElastic(canvas: PublishedElasticCanvas): ReaderElasticEdits {
  const members = new Map<string, ElasticMember>();
  const textFolds = new Map<string, TextFold>();
  for (const card of canvas.cards) {
    const {id, node, html, x, y, width, height} = card;
    members.set(id, {id, nodeId: node === undefined ? null : nodeId(node), position: {x, y},
      ...(html !== undefined && width !== undefined && height !== undefined ? {textCard: {markdown: "", width, height}} : {})});
    const fold = "fold" in card ? card.fold : undefined;
    if (fold && typeof fold === "object" && "height" in fold && typeof fold.height === "number"
      && "folded" in fold && typeof fold.folded === "boolean") textFolds.set(id, {height: fold.height, folded: fold.folded});
  }
  const document = {...createElasticDocument(), members, seeds: new Set(members.keys()),
    localEdges: new Map(canvas.edges.map(edge => [edge.id, {...edge, direction: localDirection(edge)}])),
    suppressedEdges: new Set(canvas.edges.flatMap(edge => edge.role ? [elasticSemanticEdgeId(edge.from, edge.to, edge.role, edge.label)] : []))};
  return {document, hidden: new Set(), textFolds, cardSizes: new Map()};
}

/** Use the author's collapsed height for both visual bounds and collision-aware exploration. */
function presentedText(member: ElasticMember, edits: ReaderElasticEdits) {
  const fold = edits.textFolds.get(member.id);
  return member.textCard && fold?.folded ? {...member.textCard, height: fold.height} : member.textCard;
}

/** Toggle an approved text card in this reading session. */
export function togglePublishedText(edits: ReaderElasticEdits, id: string): ReaderElasticEdits {
  const fold = edits.textFolds.get(id);
  return fold ? {...edits, textFolds: new Map(edits.textFolds).set(id, {...fold, folded: !fold.folded})} : edits;
}

/** Hide individual cards without losing positions or suppressing their approved relationships. */
export function preparePublishedElastic(canvas: PublishedElasticCanvas, publication: Publication,
  edits = initialPublishedElastic(canvas)): ReaderElasticCanvas {
  const members = new Map<string, ElasticMember>();
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const member of edits.document.members.values()) {
    if (edits.hidden.has(member.id)) continue;
    const node = member.nodeId && publication.nodes.get(member.nodeId);
    const textCard = presentedText(member, edits);
    const size = textCard ?? edits.cardSizes.get(member.id) ?? (node ? publishedElasticSize(publication, node.id, node.name) : undefined);
    if (!size) continue;
    const {x, y} = member.position, {width, height} = size;
    members.set(member.id, textCard === member.textCard ? member : {...member, textCard});
    left = Math.min(left, x - width / 2);
    right = Math.max(right, x + width / 2);
    top = Math.min(top, y - height / 2);
    bottom = Math.max(bottom, y + height / 2);
  }
  const document = {...edits.document, members, seeds: new Set(members.keys())};
  const entry = members.has(canvas.entry) ? canvas.entry : members.keys().next().value ?? canvas.entry;
  const {connectFromGates, curvedConnectors, alwaysShowGates} = canvas;
  return {document, edges: new Map(canvas.edges.map(edge => [edge.id, edge])), entry, textFolds: edits.textFolds,
    cardSizes: edits.cardSizes, spatial: edits.cardSizes.size ? elasticSpatialIndex(document, edits.cardSizes) : undefined,
    bounds: {x: left, y: top, width: right - left, height: bottom - top}, presentation: {connectFromGates, curvedConnectors, alwaysShowGates}};
}

/** Read the approved graph only, with the same role families used by desktop expansion. */
export function publishedElasticCanExpand(publication: Publication, visible: ReadonlySet<NodeId>, source: NodeId): boolean {
  return ELASTIC_RELATION_ROLES.some(role => publication.read.relations(source, role).items.some(row => row.node.id !== source && !visible.has(row.node.id)));
}

/** Reveal hidden neighbors or add a bounded batch at shared, collision-aware placements. */
export function expandPublishedElastic(publication: Publication, edits: ReaderElasticEdits, sourceId: string): ReaderElasticEdits {
  const source = edits.document.members.get(sourceId)?.nodeId;
  if (!source || edits.hidden.has(sourceId)) return edits;
  const hidden = new Set(edits.hidden), offered = new Set<NodeId>();
  let remaining: number = ELASTIC_LIMITS.expansionBatch;
  const pages = ELASTIC_RELATION_ROLES.flatMap(role => {
    const candidates = [];
    for (const {node} of publication.read.relations(source, role).items) {
      if (remaining === 0) break;
      if (node.id === source || offered.has(node.id)) continue;
      const existing = elasticMemberByNodeId(edits.document, node.id);
      if (existing && !hidden.delete(existing.id)) continue;
      offered.add(node.id);
      remaining--;
      const id = existing?.id ?? `reader-${node.id}`;
      candidates.push({id, nodeId: node.id, size: edits.cardSizes.get(id) ?? publishedElasticSize(publication, node.id, node.name)});
    }
    return candidates.length ? [{role, candidates, cursor: 0, complete: false}] : [];
  });
  if (!pages.length) return edits;
  const measurements = new Map<string, ElasticSize>();
  for (const member of edits.document.members.values()) {
    const {id, nodeId: node} = member;
    const textCard = presentedText(member, edits);
    const page = node && publication.nodes.get(node);
    if (page) measurements.set(id, edits.cardSizes.get(id) ?? publishedElasticSize(publication, page.id, page.name));
    if (textCard) measurements.set(id, textCard);
  }
  const document = expandElasticFrontier(edits.document, sourceId, pages, measurements);
  // Added cards remain independent when a reader hides the source or a different neighbor.
  return {...edits, document: {...document, seeds: new Set(document.members.keys())}, hidden};
}

/** Commit the captured movement as one reader-local edit. */
export function movePublishedElastic(edits: ReaderElasticEdits, positions: ReadonlyMap<string, ViewPoint>): ReaderElasticEdits {
  const document = moveElasticMembers(edits.document, positions);
  return document === edits.document ? edits : {...edits, document};
}

/** Set the size and center together so the opposite resize edge stays fixed. */
export function resizePublishedElastic(edits: ReaderElasticEdits, id: string, start: ViewRect, next: ViewRect): ReaderElasticEdits {
  const member = edits.document.members.get(id);
  const {x, y, width, height} = next;
  if (!member || edits.hidden.has(id) || edits.textFolds.get(id)?.folded || !validElasticPosition(next)
    || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0
    || width === start.width && height === start.height) return edits;
  const position = {x, y};
  if (member.textCard) {
    const document = updateElasticTextCardLayout(edits.document, id, {position, width, height});
    return document === edits.document ? edits : {...edits, document};
  }
  const document = moveElasticMembers(edits.document, new Map([[id, position]]));
  return {...edits, document, cardSizes: new Map(edits.cardSizes).set(id, {width, height})};
}

/** Retain a visible card so the reader always has an attention target. */
export function hidePublishedElastic(edits: ReaderElasticEdits, card: string): ReaderElasticEdits {
  return !edits.document.members.has(card) || edits.hidden.has(card) || edits.document.members.size - edits.hidden.size < 2
    ? edits : {...edits, hidden: new Set([...edits.hidden, card])};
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
