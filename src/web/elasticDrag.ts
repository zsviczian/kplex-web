/** Preview only the moved card and its rendered incident links on the owner window's frame. */
import type {ViewPoint} from "../core/plex/views/contracts";
import {publicationElasticRoute, type publicationScene} from "./scene";

type Scene = ReturnType<typeof publicationScene>;

/** Leave React and semantic projection untouched until the gesture commits. */
export function beginElasticDrag(viewport: HTMLElement, element: HTMLElement, scene: Scene, card: string) {
  const owner = viewport.ownerDocument.defaultView;
  if (!owner || !scene.cardById.has(card)) return;
  const edges = new Map(scene.edges.map(edge => [edge.id, edge]));
  const incident = Array.from(viewport.querySelectorAll<SVGGElement>("[data-publication-elastic-edge]")).flatMap(group => {
    const edge = edges.get(group.dataset.publicationElasticEdge ?? "");
    if (!edge || edge.source !== card && edge.target !== card) return [];
    const path = group.querySelector<SVGPathElement>(".kplex-edge-visible");
    if (!path) return [];
    return [{edge, group, path, label: group.querySelector<SVGGElement>(".kplex-edge-label-wrap")}];
  });
  let displacement: ViewPoint = {x: 0, y: 0};
  let frame: number | undefined;

  /** Route the moved endpoints with the same geometry used for the settled scene. */
  const paint = () => {
    frame = undefined;
    if (!element.isConnected) return;
    element.style.translate = `${displacement.x}px ${displacement.y}px`;
    const positioned = (id: string) => {
      const cardGeometry = scene.cardById.get(id)!;
      if (id !== card) return cardGeometry;
      const {bounds} = cardGeometry;
      return {...cardGeometry, bounds: {...bounds, x: bounds.x + displacement.x, y: bounds.y + displacement.y}};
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
  element.classList.add("is-publication-moving");
  return {
    move(next: ViewPoint) {
      displacement = next;
      if (frame === undefined) frame = owner.requestAnimationFrame(paint);
    },
    dispose() {
      if (frame !== undefined) owner.cancelAnimationFrame(frame);
      element.classList.remove("is-publication-moving");
      element.style.removeProperty("translate");
      for (const {edge, path, label, group} of incident) {
        group.classList.remove("is-spatial-overlapped");
        path.setAttribute("d", edge.route.d);
        label?.removeAttribute("transform");
      }
    },
  };
}
