/** Preview only the edited cards and their rendered incident links on the owner window's frame. */
import type {ViewPoint, ViewRect} from "../core/plex/views/contracts";
import {validElasticPosition} from "../core/plex/views/elastic/spatial";
import {elasticMovementPositions, type ElasticMovementItem} from "../core/plex/views/elastic/document";
import {publicationElasticRoute, type publicationScene} from "./scene";

type Scene = ReturnType<typeof publicationScene>;

/** Leave React and semantic projection untouched until the gesture commits. */
export function beginElasticDrag(viewport: HTMLElement, scene: Scene, plan: readonly ElasticMovementItem[]) {
  if (!plan.length) return;
  const preview = beginElasticPreview(viewport, scene, new Set(plan.map(item => item.id)), false);
  if (!preview) return;
  return {dispose: preview.dispose, move(delta: ViewPoint) {
    preview.move(() => {
      const boxes = new Map<string, ViewRect>();
      for (const [id, position] of elasticMovementPositions(plan, delta)) {
        const card = scene.cardById.get(id);
        if (card) boxes.set(id, {...card.bounds, ...position});
      }
      return boxes;
    });
  }};
}

/** Resize one card and route its visible links without changing the React scene. */
export function beginElasticResize(viewport: HTMLElement, scene: Scene, id: string) {
  const preview = beginElasticPreview(viewport, scene, new Set([id]), true);
  if (!preview) return;
  return {dispose: preview.dispose, move(bounds: ViewRect) {preview.move(() => new Map([[id, bounds]]));}};
}

export const elasticResizeDirections = {
  n: {x: 0, y: -1}, s: {x: 0, y: 1}, w: {x: -1, y: 0}, e: {x: 1, y: 0},
  nw: {x: -1, y: -1}, ne: {x: 1, y: -1}, sw: {x: -1, y: 1}, se: {x: 1, y: 1},
} as const;

/** Resize in world space with the edge opposite the grip fixed. */
export function resizedElasticBounds(start: ViewRect, delta: ViewPoint, direction: ViewPoint, text: boolean): ViewRect {
  const width = Math.min(Math.max(start.width, 8192), Math.max(Math.min(start.width, text ? 128 : 88), start.width + direction.x * delta.x));
  const height = Math.min(Math.max(start.height, 8192), Math.max(Math.min(start.height, text ? 96 : 24), start.height + direction.y * delta.y));
  const bounds = {x: start.x + direction.x * (width - start.width) / 2,
    y: start.y + direction.y * (height - start.height) / 2, width, height};
  return validElasticPosition(bounds) ? bounds : start;
}

function beginElasticPreview(viewport: HTMLElement, scene: Scene, ids: ReadonlySet<string>, resize: boolean) {
  const owner = viewport.ownerDocument.defaultView;
  if (!owner) return;
  const previewClass = resize ? "is-publication-resizing" : "is-publication-moving";
  const properties = resize ? ["left", "top", "width", "height"] : ["translate"];
  const moving = Array.from(viewport.querySelectorAll<HTMLElement>("[data-publication-occurrence]")).flatMap(element => {
    const id = element.dataset.publicationOccurrence ?? "";
    const card = scene.cardById.get(id);
    return card && ids.has(id) ? [{element, card, original: properties.map(property => element.style.getPropertyValue(property))}] : [];
  });
  const edges = new Map(scene.edges.map(edge => [edge.id, edge]));
  const incident = Array.from(viewport.querySelectorAll<SVGGElement>("[data-publication-elastic-edge]")).flatMap(group => {
    const edge = edges.get(group.dataset.publicationElasticEdge ?? "");
    if (!edge || !ids.has(edge.source) && !ids.has(edge.target)) return [];
    const path = group.querySelector<SVGPathElement>(".kplex-edge-visible");
    if (!path) return [];
    return [{edge, group, path, label: group.querySelector<SVGGElement>(".kplex-edge-label-wrap")}];
  });
  let pending: () => ReadonlyMap<string, ViewRect>;
  let frame: number | undefined;

  /** Route the moved endpoints with the same geometry used for the settled scene. */
  const paint = () => {
    frame = undefined;
    if (!viewport.isConnected) return;
    const boxes = pending();
    for (const {element, card} of moving) {
      const bounds = boxes.get(card.id);
      if (!bounds) continue;
      if (resize) {
        element.style.left = `${bounds.x - bounds.width / 2}px`;
        element.style.top = `${bounds.y - bounds.height / 2}px`;
        element.style.width = `${bounds.width}px`;
        element.style.height = `${bounds.height}px`;
      } else element.style.translate = `${bounds.x - card.bounds.x}px ${bounds.y - card.bounds.y}px`;
    }
    const positioned = (id: string) => {
      const cardGeometry = scene.cardById.get(id)!;
      const bounds = boxes.get(id);
      return bounds ? {...cardGeometry, bounds} : cardGeometry;
    };
    for (const {edge, path, label, group} of incident) {
      const route = publicationElasticRoute(positioned(edge.source), positioned(edge.target),
        scene.projection.connectionPresentation === "node-centers", scene.projection.connectorStyle === "bezier", edge.gatePorts);
      group.classList.toggle("is-spatial-overlapped", !route);
      if (!route) continue;
      path.setAttribute("d", route.d);
      label?.setAttribute("transform", `translate(${route.midpoint.x - edge.route.midpoint.x} ${route.midpoint.y - edge.route.midpoint.y})`);
    }
  };
  for (const {element} of moving) element.classList.add(previewClass);
  return {
    move(next: typeof pending) {
      pending = next;
      if (frame === undefined) frame = owner.requestAnimationFrame(paint);
    },
    dispose() {
      if (frame !== undefined) owner.cancelAnimationFrame(frame);
      for (const {element, original} of moving) {
        element.classList.remove(previewClass);
        properties.forEach((property, index) => element.style.setProperty(property, original[index]));
      }
      for (const {edge, path, label, group} of incident) {
        group.classList.remove("is-spatial-overlapped");
        path.setAttribute("d", edge.route.d);
        label?.removeAttribute("transform");
      }
    },
  };
}
