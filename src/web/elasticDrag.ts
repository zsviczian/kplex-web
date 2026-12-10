/** Preview only the moved cards and their rendered incident links on the owner window's frame. */
import type {ViewPoint} from "../core/plex/views/contracts";
import {elasticMovementPositions, type ElasticMovementItem} from "../core/plex/views/elastic/document";
import {publicationElasticRoute, type publicationScene} from "./scene";

type Scene = ReturnType<typeof publicationScene>;

/** Leave React and semantic projection untouched until the gesture commits. */
export function beginElasticDrag(viewport: HTMLElement, scene: Scene, plan: readonly ElasticMovementItem[]) {
  const owner = viewport.ownerDocument.defaultView;
  if (!owner || !plan.length) return;
  const ids = new Set(plan.map(item => item.id));
  const moving = Array.from(viewport.querySelectorAll<HTMLElement>("[data-publication-occurrence]")).flatMap(element => {
    const id = element.dataset.publicationOccurrence ?? "";
    const card = scene.cardById.get(id);
    return card && ids.has(id) ? [{element, card}] : [];
  });
  const edges = new Map(scene.edges.map(edge => [edge.id, edge]));
  const incident = Array.from(viewport.querySelectorAll<SVGGElement>("[data-publication-elastic-edge]")).flatMap(group => {
    const edge = edges.get(group.dataset.publicationElasticEdge ?? "");
    if (!edge || !ids.has(edge.source) && !ids.has(edge.target)) return [];
    const path = group.querySelector<SVGPathElement>(".kplex-edge-visible");
    if (!path) return [];
    return [{edge, group, path, label: group.querySelector<SVGGElement>(".kplex-edge-label-wrap")}];
  });
  let displacement: ViewPoint = {x: 0, y: 0};
  let frame: number | undefined;

  /** Route the moved endpoints with the same geometry used for the settled scene. */
  const paint = () => {
    frame = undefined;
    if (!viewport.isConnected) return;
    const positions = elasticMovementPositions(plan, displacement);
    for (const {element, card} of moving) {
      const position = positions.get(card.id);
      if (position) element.style.translate = `${position.x - card.bounds.x}px ${position.y - card.bounds.y}px`;
    }
    const positioned = (id: string) => {
      const cardGeometry = scene.cardById.get(id)!;
      const position = positions.get(id);
      return position ? {...cardGeometry, bounds: {...cardGeometry.bounds, ...position}} : cardGeometry;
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
  for (const {element} of moving) element.classList.add("is-publication-moving");
  return {
    move(next: ViewPoint) {
      displacement = next;
      if (frame === undefined) frame = owner.requestAnimationFrame(paint);
    },
    dispose() {
      if (frame !== undefined) owner.cancelAnimationFrame(frame);
      for (const {element} of moving) {
        element.classList.remove("is-publication-moving");
        element.style.removeProperty("translate");
      }
      for (const {edge, path, label, group} of incident) {
        group.classList.remove("is-spatial-overlapped");
        path.setAttribute("d", edge.route.d);
        label?.removeAttribute("transform");
      }
    },
  };
}
