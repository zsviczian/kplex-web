/** Resolve shared view projection and paint geometry for a standalone publication. */
import type {NodeId} from "../core/graph/model";
import {LinkDirection, RelationType, type Role} from "../core/graph/relations";
import {connectorCenterPoints, connectorGatePoint, edgeGeometry} from "../core/plex/connectorGeometry";
import {gateDiameter, nodeLabelFontSize, nodeSize, siblingNodeSize} from "../core/plex/nodeGeometry";
import {publicationRoles, type PublishedStyle} from "../core/plex/publication";
import {classicNodePorts, classicViewDefinition} from "../core/plex/views/classic/definition";
import {siblingScale, type ClassicGeometryPreferences} from "../core/plex/views/classic/geometry";
import {composeCrossLinks, crossLinkPort} from "../core/plex/views/crossLinks";
import {elasticSemanticEdgeId, elasticViewDefinition, nearestElasticPorts} from "../core/plex/views/elastic/definition";
import {ELASTIC_LIMITS} from "../core/plex/views/elastic/document";
import {mindMapViewDefinition} from "../core/plex/views/mindmap/definition";
import type {MindMapState} from "../core/plex/views/mindmap/state";
import type {PhysicalPort, PlexArea, PlexOccurrence, PlexViewEdge, PlexViewRelation, ViewPoint, ViewRect} from "../core/plex/views/contracts";
import type {Publication} from "./publication";
import type {PublicationView} from "../core/plex/publicationCanvas";
import {publishedElasticSize, type ReaderElasticCanvas} from "./elasticPublication";

const defaultGeometry: ClassicGeometryPreferences = {
  compactingFactor: 2, horizontalCompactingFactor: 2, compactView: false, minLinkLength: 18,
  parentColumns: 2, childColumns: 5, siblingRelativeSize: 85,
  parentMaxHeight: 300, childMaxHeight: 400, friendMaxHeight: 350, siblingMaxHeight: 250,
};
const defaultTypography = {baseFontSize: 12.4, wrapNodeLabels: false, propertyFontSize: 10};
const emptyCardStyle: PublishedStyle = {};
const oppositePorts = {top: "bottom", bottom: "top", left: "right", right: "left"} as const;
export type PublicationStripId = "left" | "right" | "sibling";
export type PublicationScrollOffsets = Readonly<Partial<Record<PublicationStripId, number>>>;
export type PublicationStripBounds = NonNullable<PlexArea["viewport"]>;

function isStrip(id: string | undefined): id is PublicationStripId {
  return id === "left" || id === "right" || id === "sibling";
}

type ConnectorCard = Readonly<{bounds: ViewRect; radius: number; gateSize: number}>;

/** Reuse the same path for a settled connector and its pointer preview. */
export function publicationElasticRoute(source: ConnectorCard, target: ConnectorCard, centered: boolean, curved: boolean,
  gatePorts?: readonly [PhysicalPort, PhysicalPort]) {
  const [from, to] = gatePorts ?? nearestElasticPorts(source.bounds, target.bounds);
  const points = centered ? connectorCenterPoints({...source.bounds, radius: source.radius}, {...target.bounds, radius: target.radius})
    : {source: connectorGatePoint(source.bounds, from, source.gateSize), target: connectorGatePoint(target.bounds, to, target.gateSize)};
  return points && edgeGeometry(points.source, points.target, from, to, curved ? "bezier" : "straight");
}

/** Resolve the publication's presentation around the same projection and layout used in Obsidian. */
export function publicationScene(publication: Publication, attention: NodeId, renderSiblings = true,
  view: PublicationView = "compass", mindMapState?: MindMapState, showCrossLinks = false, childColumnLimit?: number,
  elastic?: ReaderElasticCanvas, elasticWindow?: ViewRect) {
  const {read} = publication;
  const appearance = publication.manifest?.appearance;
  const flipped = appearance?.flip ?? false;
  const preferences = {...defaultGeometry, ...appearance?.geometry, flipEastWest: flipped};
  if (childColumnLimit !== undefined) preferences.childColumns = Math.min(preferences.childColumns, childColumnLimit);
  if (publication.manifest) preferences.siblingMaxHeight += 72;
  const typography = {baseFontSize: appearance?.typography?.baseFontSize ?? defaultTypography.baseFontSize,
    wrapNodeLabels: appearance?.typography?.wrapNodeLabels ?? defaultTypography.wrapNodeLabels,
    propertyFontSize: appearance?.typography?.propertyFontSize ?? defaultTypography.propertyFontSize};
  const ports = classicNodePorts(flipped);
  const mindMap = view === "mindmap";
  const definition = elastic ? elasticViewDefinition : mindMap ? mindMapViewDefinition : classicViewDefinition;
  let elasticDocument = elastic?.document;
  if (elastic && elasticDocument && !showCrossLinks) {
    const localEdges = new Map(elasticDocument.localEdges), suppressedEdges = new Set(elasticDocument.suppressedEdges);
    for (const {id, from, to, role, label, crossLink} of elastic.edges.values()) if (crossLink) {
      localEdges.delete(id);
      if (role) suppressedEdges.delete(elasticSemanticEdgeId(from, to, role, label));
    }
    elasticDocument = {...elasticDocument, localEdges, suppressedEdges};
  }
  const projection = elastic && elasticDocument ? definition.project({attention, read, maximum: ELASTIC_LIMITS.scene, state: null,
    document: {document: elasticDocument, retained: [elastic.entry], viewport: elasticWindow, spatial: elastic.spatial, showCrossLinks},
    configuration: {status: "available", values: elastic.presentation}})
    : definition.project({attention, read, maximum: appearance?.maximum ?? 100,
      ...(mindMap ? {layoutRoot: attention, state: mindMapState} : {state: {renderSiblings},
        configuration: {status: "available", values: {flipEastWest: flipped}}})});
  if (!projection) throw new Error("Publication attention is unavailable");
  const measured = projection.occurrences.map(occurrence => {
    const center = occurrence.id === projection.entry;
    const text = occurrence.synthetic?.kind === "document-text" ? occurrence.synthetic : undefined;
    if (text) return {occurrence, node: undefined, center, fontSize: typography.baseFontSize ?? 16, style: emptyCardStyle, gateSize: 0,
      measurement: {id: occurrence.id, width: text.width, height: text.height, expandedWidth: text.width,
        expandedReserve: 0, mini: null, envelope: null}};
    const node = occurrence.nodeId && read.node(occurrence.nodeId);
    if (!node) throw new Error("Publication occurrence is unavailable");
    const centerGeometry = center && !elastic;
    const sibling = occurrence.role === "sibling";
    const scale = sibling ? siblingScale(preferences) : 1;
    const published = publication.published.get(node.id);
    const roles = published?.roleStyles;
    // Native style applies the relation layer before the occurrence layer for inferred siblings.
    const inferred = occurrence.relation?.relationType === RelationType.INFERRED ? roles?.inferred : undefined;
    const role = !elastic && center ? roles?.center : sibling ? roles?.sibling : undefined;
    const style = {...published?.style, ...inferred, ...role};
    const styleFont = role?.fontSize ?? inferred?.fontSize ?? published?.style?.fontSize
      ?? (elastic ? 18 : centerGeometry ? 30 : sibling ? 15 : 20);
    const gateRadius = role?.gateRadius ?? inferred?.gateRadius ?? published?.style?.gateRadius ?? 5;
    const fontSize = nodeLabelFontSize(styleFont * scale, center, typography.baseFontSize) * (sibling && publication.manifest ? .7 : 1);
    const base = nodeSize(node.name, styleFont, typography, centerGeometry, node.maxLabelLength);
    if ((elastic ? published?.style?.icon : style.icon) != null) base.width += centerGeometry ? 22 : 17;
    const measuredSize = siblingNodeSize(base, scale, styleFont * scale, typography);
    const size = elastic ? elastic.cardSizes.get(occurrence.id) ?? publishedElasticSize(publication, node.id, node.name) : measuredSize;
    return {occurrence, node, center, fontSize, style, gateSize: gateDiameter({gateRadius: gateRadius * scale}),
      measurement: {id: occurrence.id, ...size, expandedWidth: size.width, expandedReserve: 0, mini: null, envelope: null,
        controlReserve: occurrence.branch?.canExpand ? {right: 0, bottom: 23} : undefined}};
  });
  const layout = definition.layout(projection, measured.map(row => row.measurement),
    {...preferences, alignSiblingsToFirstParent: Boolean(publication.manifest)}, false);
  const crossLinks: PlexViewEdge[] = [];
  let crossLinksLimited = false;
  if (showCrossLinks && !elastic) {
    type PositionedThought = ViewPoint & {node: NodeId; occurrence: PlexOccurrence};
    const copies = new Map<string, PositionedThought[]>();
    for (const {node, occurrence, center} of measured) {
      if (!node || !mindMap && center) continue;
      const positions = copies.get(node.id) ?? [];
      positions.push({...layout.positions.get(occurrence.id)!, node: node.id, occurrence});
      copies.set(node.id, positions);
    }
    const primary = projection.edges.flatMap(edge => edge.kind === "semantic" ? [[edge.sourceNode, edge.targetNode] as const] : []);
    crossLinksLimited = composeCrossLinks(copies, primary, function* (source): Iterable<PlexViewRelation> {
      for (const role of publicationRoles) yield* read.relations(source.node, role).items;
    }, relation => relation.node.id, (entry, role) => crossLinkPort(mindMap ? entry.occurrence.ports : ports, entry.occurrence.peerPort?.side, role),
    ({source, target, sourcePort, targetPort}, relation) => {
      crossLinks.push({id: JSON.stringify(["cross", source.occurrence.id, target.occurrence.id]), kind: "semantic",
        source: source.occurrence.id, target: target.occurrence.id, sourceNode: source.node, targetNode: target.node, sourcePort, targetPort, relation});
    });
  }
  const centered = projection.connectionPresentation === "node-centers";
  const allEdges = [...projection.edges, ...crossLinks].map(edge => {
    const role = elastic?.edges.get(edge.id)?.role;
    const port = !centered && role ? crossLinkPort(classicNodePorts(false), undefined, role) : undefined;
    return port ? {...edge, sourcePort: port, targetPort: oppositePorts[port]} : edge;
  });
  const connections = new Map<string, Map<PhysicalPort, number>>();
  if (mindMap || elastic && !centered) {
    /** These views count rendered incidence at its actual connector gates. */
    const count = (id: string, port: PhysicalPort): void => {
      const byPort = connections.get(id) ?? new Map<PhysicalPort, number>();
      byPort.set(port, (byPort.get(port) ?? 0) + 1);
      connections.set(id, byPort);
    };
    for (const edge of allEdges) {count(edge.source, edge.sourcePort); count(edge.target, edge.targetPort);}
  }
  const strips = new Map<PublicationStripId, PublicationStripBounds>();
  if (!mindMap) for (const {id, viewport} of layout.areas) {
    if (viewport && isStrip(id)) strips.set(id, viewport);
  }
  const cards = measured.map(({occurrence, node, center, fontSize, gateSize, style}) => {
    const area = occurrence.areaId === "right" && preferences.lateralArrangement === "left" ? "left" : occurrence.areaId;
    const role: Role | "center" = occurrence.role ?? (elastic && !center ? "child" : "center");
    return {
      id: occurrence.id, node, center, fontSize, gateSize, style, role, radius: !node || style.sharp ? 5 : center ? 18 : 12,
      bounds: layout.positions.get(occurrence.id)!,
      branch: occurrence.branch,
      strip: isStrip(area) && strips.has(area) ? area : undefined,
      gates: centered || !node ? [] : mindMap || elastic ? [...connections.get(occurrence.id) ?? []].map(([side, count]) => ({side, count}))
        : (Object.keys(ports) as PhysicalPort[]).map(side => {
          const role = ports[side]!;
          const peers = role === "left" ? "previous" : role === "right" ? "next" : null;
          const rows = read.relations(node.id, role).items;
          const count = peers ? new Set([...rows, ...read.relations(node.id, peers).items].map(row => row.node.id)).size : rows.length;
          return {side, count};
        }),
    };
  });
  const cardById = new Map(cards.map(card => [card.id, card]));
  const edges = allEdges.flatMap((edge, index) => {
    const source = cardById.get(edge.source)!, target = cardById.get(edge.target)!;
    const wire = elastic?.edges.get(edge.id);
    const explicitGate = wire && ("fromSide" in wire || "toSide" in wire);
    const gatePorts = edge.kind === "semantic" || wire?.role || explicitGate ? [edge.sourcePort, edge.targetPort] as const : undefined;
    const route = publicationElasticRoute(source, target, centered, projection.connectorStyle !== "straight",
      elastic ? gatePorts : [edge.sourcePort, edge.targetPort]);
    if (!route) return [];
    const direction = edge.kind === "semantic" ? edge.relation.direction : edge.local?.direction;
    const style = edge.kind === "semantic" ? publication.linkStyle(edge.sourceNode, edge.targetNode, edge.relation.role) : wire?.style;
    const label = (edge.kind === "semantic" ? edge.relation.definition : edge.local?.label) ?? null;
    return [{id: edge.id, source: edge.source, target: edge.target, route, label, labelSize: style?.labelSize, labelColor: style?.labelColor,
      crossLink: index >= projection.edges.length || wire?.crossLink === true || edge.kind === "semantic" && edge.crossLink === true,
      sourcePort: edge.sourcePort, targetPort: edge.targetPort, gatePorts,
      stroke: style?.stroke, strokeWidth: style?.width,
      startHead: style?.startHead ?? ((style?.arrowStart ?? (direction === LinkDirection.FROM || direction === LinkDirection.BOTH)) ? "arrow" : undefined),
      endHead: style?.endHead ?? ((style?.arrowEnd ?? (direction === LinkDirection.TO || direction === LinkDirection.BOTH)) ? "arrow" : undefined)}];
  });
  return {cards, cardById, edges, strips, wrap: typography.wrapNodeLabels, truncated: projection.truncated || crossLinksLimited, projection,
    elasticDocument};
}

type Scene = ReturnType<typeof publicationScene>;
type Card = Scene["cards"][number];
type Edge = Scene["edges"][number];

/** Map a scrolled card into canvas coordinates for keyboard navigation and connector paint. */
export function publicationCardBounds(scene: Scene, card: Card, scrolls: PublicationScrollOffsets) {
  if (!card.strip) return card.bounds;
  const panel = scene.strips.get(card.strip)!;
  return {...card.bounds, y: card.bounds.y + panel.y - panel.contentTop - (scrolls[card.strip] ?? panel.initialScrollTop)};
}

/** A clipped lateral or sibling gate only owns a connector while it is visible. */
function displayedGate(scene: Scene, card: Card, port: PhysicalPort, scrolls: PublicationScrollOffsets) {
  const point = connectorGatePoint(publicationCardBounds(scene, card, scrolls), port, card.gateSize);
  if (!card.strip) return point;
  const {y, height} = scene.strips.get(card.strip)!;
  return point.y >= y && point.y <= y + height ? point : null;
}

/** Reposition both endpoints independently when they belong to scroll strips. */
export function publicationEdgeRoute(scene: Scene, edge: Edge, scrolls: PublicationScrollOffsets): Edge["route"] | null {
  const source = scene.cardById.get(edge.source)!, target = scene.cardById.get(edge.target)!;
  if (!source.strip && !target.strip) return edge.route;
  const from = displayedGate(scene, source, edge.sourcePort, scrolls), to = displayedGate(scene, target, edge.targetPort, scrolls);
  return from && to ? edgeGeometry(from, to, edge.sourcePort, edge.targetPort, "bezier") : null;
}
