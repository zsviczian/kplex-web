/** Render one standalone reader's navigation, scrollable graph and camera. */
import {Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent} from "react";
import {nodeId, type NodeId} from "../core/graph/model";
import {publicationThemePath, type PublishedElasticCanvas} from "../core/plex/publication";
import {SEARCH_FOCUS_SHORTCUT} from "../core/plex/shortcutPresentation";
import type {ViewPoint, ViewRect} from "../core/plex/views/contracts";
import {reduceMindMap} from "../core/plex/views/mindmap/actions";
import type {MindMapState} from "../core/plex/views/mindmap/state";
import {compassControls, readerThemeControls} from "../lang/webPublication";
import {bindHoverHighlight, HoverHighlight} from "../ui/components/hoverHighlight";
import {PlexArrowMarkers, PlexConnectorLabel, PlexConnectorStroke, PlexGate, PlexNodeCard, PlexNodeLabel, PlexNodeText, plexMarker} from "../ui/features/PlexPaint";
import {sanitizePublicationContent} from "../ui/features/publicationContent";
import {youtubeEmbed} from "../ui/features/urlEmbed";
import {shortPublicationId, type Publication} from "./publication";
import {publicationMediaScope, type PublicationResources} from "./resources";
import {publicationAddress, type PublicationLocation, usePublicationNavigation} from "./navigation";
import {defaultPublicationCanvas, type PublicationCanvasSettings} from "../core/plex/publicationCanvas";
import {PublicationAddressMenu} from "./PublicationAddressMenu";
import {PublicationBrand, publicationResourceLinks} from "./PublicationBrand";
import {PublicationCanvasMenu} from "./PublicationCanvasMenu";
import {PublicationControl, PublicationGlyph} from "./PublicationControl";
import {PublicationIcon} from "./PublicationIcon";
import {usePublicationMotion} from "./publicationMotion";
import {PublicationScrollStrip, stripScrollSelector} from "./PublicationScrollStrip";
import {PublicationTools} from "./PublicationTools";
import {PublicationSidecar} from "./PublicationSidecar";
import {canEmbedPublicationYouTube, publicationYouTubeFrame} from "./publicationVideo";
import {lateralDockMinWidth, PublicationWorkspace} from "./PublicationWorkspace";
import {publicationCardBounds, publicationEdgeRoute, publicationScene, type PublicationScrollOffsets, type PublicationStripBounds} from "./scene";
import {readPublicationTheme, selectPublicationTheme} from "./theme";
import type {PublicationThemeMode} from "../core/plex/publicationTheme";
import {elasticPublicationWindow, expandPublishedElastic, hidePublishedElastic, initialPublishedElastic, movePublishedElastic,
  preparePublishedElastic, publicationPins, publishedElasticCanExpand, publishedElasticCanvas, publishedElasticEntry, resizePublishedElastic, temporaryPublicationCanvas, togglePublishedText,
  type PublicationPin, type ReaderElasticEdits} from "./elasticPublication";
import {beginElasticDrag, beginElasticResize, elasticResizeDirections, resizedElasticBounds} from "./elasticDrag";
import {elasticMovementPositions, planElasticMovement, type ElasticMovementDepth, type ElasticMovementItem} from "../core/plex/views/elastic/document";

type Camera = ViewPoint & {scale: number};
type Pointer = ViewPoint & {inStrip: boolean};
type CardTap = {pointer: number; target: HTMLElement; origin: ViewPoint; started: number; cancelled: boolean};
const cardTapSlop = 5;
const cardTapHold = 500;

/** Admit only the canonical player link emitted by the canvas publisher. Keep a watch link for offline use. */
function bindCanvasVideo(link: HTMLAnchorElement, document: Document, resources: PublicationResources | undefined): void {
  const match = /^https:\/\/www\.youtube\.com\/embed\/([A-Za-z0-9_-]{11})(?:\?|$)/.exec(link.href);
  const player = match && youtubeEmbed(link.href);
  if (!match || !player) {link.removeAttribute("href");return;}
  const title = link.textContent?.trim() || "YouTube";
  const watch = new URL("https://www.youtube.com/watch");
  watch.searchParams.set("v", match[1]);
  const start = new URL(player.url).searchParams.get("start");
  if (start) watch.searchParams.set("t", start);
  link.href = watch.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = title === "YouTube" ? compassControls.canvasWatchYouTube : title;
  link.dataset.publicationCanvasVideo = "link";
  if (!canEmbedPublicationYouTube(resources, player)) return;
  const frame = document.createElement("iframe");
  frame.className = publicationYouTubeFrame.className;
  frame.title = title;
  frame.loading = "lazy";
  if (player.aspectRatio) frame.style.aspectRatio = String(player.aspectRatio);
  frame.setAttribute("sandbox", publicationYouTubeFrame.sandbox);
  frame.allow = publicationYouTubeFrame.allow;
  frame.allowFullscreen = publicationYouTubeFrame.allowFullScreen;
  frame.referrerPolicy = publicationYouTubeFrame.referrerPolicy;
  frame.src = player.url;
  link.before(frame);
}

/** Render only verified publication media and the supported public video link. */
function CanvasTextContent({html, summary = false, resources}: {html: string; summary?: boolean; resources?: PublicationResources}) {
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = content.current;
    if (!root) return;
    const fragment = sanitizePublicationContent(html, root.ownerDocument, {
      nodeIds: new Set(), assetPaths: summary ? new Set() : resources?.assetPaths ?? new Set(), allowExternalLinks: !summary, deferMedia: true,
    });
    if (summary) {
      const firstBlock = fragment.firstElementChild?.textContent ?? fragment.textContent;
      const firstLine = firstBlock?.trim().split(/\r?\n/, 1)[0].slice(0, 160);
      root.textContent = firstLine ? firstLine + "…" : compassControls.elasticTextCard;
    } else {
      fragment.querySelectorAll<HTMLAnchorElement>("a[href]").forEach(link => bindCanvasVideo(link, root.ownerDocument, resources));
      root.replaceChildren(fragment);
      if (!resources || !root.ownerDocument.defaultView) return;
      const media = publicationMediaScope(root.ownerDocument.defaultView, resources);
      const images = root.querySelectorAll<HTMLImageElement>("img[data-publication-asset]");
      void (async () => {
        for (const image of Array.from(images)) {
          try {
            const url = await media.url(image.dataset.publicationAsset ?? "");
            media.signal.throwIfAborted();
            image.src = url;
            delete image.dataset.publicationAsset;
          } catch {if (media.signal.aborted) return;}
        }
      })();
      return () => media.dispose();
    }
  }, [html, summary, resources]);
  return summary ? <div ref={content} className="kplex-elastic-text-heading" />
    : <div ref={content} className="kplex-elastic-text-content kplex-publication-prose" data-publication-text-content tabIndex={0} />;
}
type ElasticDrag = {canvas: string; card: string; pointer: number; origin: ViewPoint; scale: number; depth: ElasticMovementDepth;
  edits: ReaderElasticEdits | undefined; plan?: readonly ElasticMovementItem[];
  preview?: ReturnType<typeof beginElasticDrag>; delta?: ViewPoint};
type ElasticResize = {canvas: string; card: string; pointer: number; origin: ViewPoint; scale: number; start: ViewRect;
  direction: ViewPoint; text: boolean; edits: ReaderElasticEdits | undefined; preview: ReturnType<typeof beginElasticResize>};
type HoverTarget = {occurrence: string; port?: string};
const directionalKeys = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]} as const;
const resizeShortcut = "Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown";
const resizeEdges = Object.keys(elasticResizeDirections) as (keyof typeof elasticResizeDirections)[];
const shortcuts = {back: "Alt+ArrowLeft", forward: "Alt+ArrowRight", sidecar: "Alt+Shift+S"} as const;
const stripLabels = {left: compassControls.friends, right: compassControls.challengers, sibling: compassControls.siblings};
const toolbarThemes = [["light", readerThemeControls.light, "sun"], ["dark", readerThemeControls.dark, "moon"],
  ["system", readerThemeControls.auto, "sun-moon"]] as const;
const dockChoices = [["right", compassControls.sidecarRight], ["left", compassControls.sidecarLeft], ["bottom", compassControls.sidecarBottom]] as const;
const dockIcons = {right: "panel-right", left: "panel-left", bottom: "panel-bottom"} as const;
const narrowGraphWidth = 600;
const minimumElasticScale = .025;
const emptyScroll: PublicationScrollOffsets = {};

/** Keep wheel input and one-finger scrolling local to a clipped column. */
function withinStrip(event: {target: EventTarget | null}, viewport: HTMLDivElement): boolean {
  const Element = viewport.ownerDocument.defaultView?.Element;
  return Boolean(Element && event.target instanceof Element && event.target.closest(stripScrollSelector));
}

function gesture(first: Pointer, second?: Pointer) {
  return second ? {x: (first.x + second.x) / 2, y: (first.y + second.y) / 2,
    distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y))} : {...first, distance: 1};
}

/** Mount-local navigation, camera and the bounded shared view scene. */
export function Compass({publication, markerPrefix, resources, browser}: {publication: Publication; markerPrefix: string; resources?: PublicationResources; browser?: Window}) {
  const reader = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const exitLayer = useRef<HTMLDivElement>(null);
  const motion = usePublicationMotion(viewport, exitLayer);
  const spatialNavigation = useRef(false);
  const [temporaryCanvas, setTemporaryCanvas] = useState<PublishedElasticCanvas>();
  const navigation = usePublicationNavigation(publication, browser, id => {
    setTemporaryCanvas(undefined);
    if (!spatialNavigation.current) motion.capture(id);
  });
  const settings: PublicationCanvasSettings = {...defaultPublicationCanvas,
    crosslinks: publication.manifest?.appearance?.showCrossLinks ?? defaultPublicationCanvas.crosslinks,
    ...publication.manifest?.canvasDefaults,
    ...navigation.attention.canvas};
  const {siblings: showSiblings, crosslinks: showCrossLinks, ontology: showOntology, sidecar: sidecarOpen} = settings;
  const view = temporaryCanvas ? "elastic" : settings.view;
  const namedCanvas = temporaryCanvas ?? (view === "elastic" ? publishedElasticCanvas(publication, settings.canvas) : undefined);
  const canvasTexts = useMemo(() => new Map(namedCanvas?.cards.flatMap(card =>
    card.html === undefined ? [] : [[card.id, card.html] as const])), [namedCanvas]);
  const [canvasEdits, setCanvasEdits] = useState<ReadonlyMap<string, ReaderElasticEdits>>(() => new Map());
  const edits = namedCanvas && canvasEdits.get(namedCanvas.id);
  const [localAttention, setLocalAttention] = useState<{canvas: string; base: NodeId; id: NodeId}>();
  const elastic = useMemo(() => namedCanvas && preparePublishedElastic(namedCanvas, publication, edits), [namedCanvas, publication, edits]);
  const elasticVisible = useMemo(() => new Set([...elastic?.document.members.values() ?? []].flatMap(({nodeId}) => nodeId === null ? [] : [nodeId])), [elastic]);
  const savedAttention = navigation.attention.id;
  const focused = localAttention?.canvas === namedCanvas?.id && localAttention?.base === savedAttention ? localAttention.id : savedAttention;
  const attention = elastic && !elasticVisible.has(focused) ? elastic.document.members.get(elastic.entry)?.nodeId ?? savedAttention : focused;
  spatialNavigation.current = Boolean(elastic);
  const [canvasWindow, setCanvasWindow] = useState<{id: string; bounds: ViewRect}>();
  const currentCanvasWindow = useRef<typeof canvasWindow>(undefined);
  const renderedCanvas = useRef<typeof namedCanvas>(undefined);
  const renderedAttention = useRef<NodeId>(undefined);
  const resetFit = useRef(false);
  const graphSize = useRef({width: 0, height: 0});
  const [mindMapState, setMindMapState] = useState<MindMapState>();
  const [hovered, setHovered] = useState<HoverTarget | null>(null);
  const hover = useRef<HoverHighlight<HoverTarget>>(null);
  const [childColumnLimit, setChildColumnLimit] = useState<number>();
  const [canDockLaterally, setCanDockLaterally] = useState(true);
  const dock = canDockLaterally ? settings.dock : "bottom";
  const elasticWindow = canvasWindow?.id === namedCanvas?.id ? canvasWindow?.bounds : undefined;
  const scene = useMemo(() => publicationScene(publication, attention, showSiblings, view, mindMapState, showCrossLinks, childColumnLimit,
    elastic, elasticWindow), [publication, attention, showSiblings, view, mindMapState, showCrossLinks, childColumnLimit, elastic, elasticWindow]);
  const viewLabel = namedCanvas ? `${compassControls.elastic} · ${namedCanvas.title}`
    : view === "mindmap" ? compassControls.mindMap : compassControls.view;
  const entry = scene.cards.find(card => card.center)!;
  const [stripScroll, setStripScroll] = useState<{attention: NodeId; offsets: PublicationScrollOffsets}>();
  const scrolls = stripScroll?.attention === attention ? stripScroll.offsets : emptyScroll;
  const group = useRef<HTMLDivElement>(null);
  const cameraActions = useRef<HTMLDivElement>(null);
  const camera = useRef<Camera>({x: 0, y: 0, scale: 1});
  const manuallyMoved = useRef(false);
  const pointerState = useRef<{points: Map<number, Pointer>; origin: Pointer | null; moved: boolean; cardTap?: CardTap}>(
    {points: new Map(), origin: null, moved: false});
  const elasticDrag = useRef<ElasticDrag | undefined>(undefined);
  const elasticResize = useRef<ElasticResize | undefined>(undefined);
  const focusCenter = useRef(false);
  const captionId = useId();
  const sidecarToggle = useRef<HTMLButtonElement>(null);
  const [searchFocus, focusSearch] = useState(0);
  const [addressMenu, setAddressMenu] = useState<{id: NodeId; anchor: HTMLElement} | null>(null);
  const [canvasMenu, setCanvasMenu] = useState<{anchor: HTMLElement; point?: ViewPoint} | null>(null);
  const [cardMenu, setCardMenu] = useState<{anchor: HTMLElement; card: string} | null>(null);
  const [themeMenu, setThemeMenu] = useState<HTMLButtonElement | null>(null);
  const [addressCopied, setAddressCopied] = useState(false);
  const readerKey = useRef<(event: KeyboardEvent) => void>(() => {});
  const historyList = useRef<HTMLOListElement>(null);
  const [theme, setTheme] = useState<CSSProperties>();
  const [themeFailed, setThemeFailed] = useState(false);
  const [systemMode, setSystemMode] = useState<PublicationThemeMode>("light");
  const exportedMode = publication.manifest?.colorMode;
  const pins = useMemo(() => publicationPins(publication), [publication]);
  const authorMode = theme?.colorScheme === "dark" ? "dark" : theme?.colorScheme === "light" ? "light" : undefined;
  const themeChoice = exportedMode === "both" ? settings.theme : exportedMode ?? authorMode ?? "system";
  const colorMode = themeChoice === "system" ? systemMode : themeChoice;
  const [, themeName, themeIcon] = toolbarThemes.find(([mode]) => mode === themeChoice)!;
  const toggleSidecar = () => navigation.changeCanvas({sidecar: !sidecarOpen});

  const routes = useMemo(() => scene.edges.flatMap(edge => {
    const route = publicationEdgeRoute(scene, edge, scrolls);
    return route ? [{edge, route}] : [];
  }), [scene, scrolls]);
  const highlightedEdges = new Set<string>();
  const highlightedCards = new Set<string>();
  if (hovered) for (const {edge} of routes) {
    if (edge.source === hovered.occurrence && (!hovered.port || edge.sourcePort === hovered.port) ||
      edge.target === hovered.occurrence && (!hovered.port || edge.targetPort === hovered.port)) {
      highlightedEdges.add(edge.id);
      highlightedCards.add(edge.source);
      highlightedCards.add(edge.target);
    }
  }
  const emphasis = (highlighted: boolean) => highlighted ? " is-highlighted" : highlightedEdges.size ? " is-dimmed" : "";

  useLayoutEffect(() => {
    const root = reader.current, graph = viewport.current, owner = root?.ownerDocument.defaultView;
    if (!root || !graph || !owner) return;
    /** The reader width governs docking. The remaining graph width governs the child grid. */
    const measure = () => {
      const width = graph.clientWidth;
      setCanDockLaterally(root.clientWidth >= lateralDockMinWidth);
      setChildColumnLimit(width < 360 ? 1 : width < narrowGraphWidth ? 2 : width < 880 ? 3 : undefined);
    };
    const observer = new owner.ResizeObserver(measure);
    observer.observe(root);
    observer.observe(graph);
    measure();
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = viewport.current, owner = element?.ownerDocument.defaultView;
    if (!element || !owner) return;
    const highlight = new HoverHighlight<HoverTarget>(owner, true, setHovered);
    hover.current = highlight;
    const unbind = bindHoverHighlight(element, highlight);
    return () => {hover.current = null; unbind();};
  }, []);
  useLayoutEffect(() => {hover.current?.clear();}, [scene]);
  useEffect(() => {
    const owner = viewport.current?.ownerDocument.defaultView;
    if (!addressCopied || !owner) return;
    const timer = owner.setTimeout(() => setAddressCopied(false), 3500);
    return () => owner.clearTimeout(timer);
  }, [addressCopied]);

  /** Standalone shortcuts also work before the reader has received its first focus. */
  readerKey.current = event => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey) return;
    if (resources && event.key === SEARCH_FOCUS_SHORTCUT.key && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) focusSearch(value => value + 1);
      return;
    }
    const target = event.target as HTMLElement | null;
    if (!event.altKey || target?.isContentEditable || target?.closest?.("input,textarea,select")) return;
    if (resources && event.shiftKey && (event.code === "KeyS" || event.key.toLowerCase() === "s")) {
      event.preventDefault();
      if (!event.repeat) toggleSidecar();
    } else if (!event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      if (!event.repeat) moveHistory(event.key === "ArrowLeft" ? -1 : 1);
    }
  };
  useEffect(() => {
    if (!browser) return;
    const onKey = (event: KeyboardEvent) => readerKey.current(event);
    browser.addEventListener("keydown", onKey);
    return () => browser.removeEventListener("keydown", onKey);
  }, [browser]);
  useLayoutEffect(() => {
    const list = historyList.current;
    if (list) list.scrollLeft = list.scrollWidth;
  }, [navigation.visits]);

  useEffect(() => {
    const scheme = viewport.current?.ownerDocument.defaultView?.matchMedia("(prefers-color-scheme: dark)");
    if (!scheme) return;
    const sync = () => setSystemMode(scheme.matches ? "dark" : "light");
    sync();
    scheme.addEventListener("change", sync);
    return () => scheme.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const owner = viewport.current?.ownerDocument.defaultView;
    if (!owner || !resources?.has(publicationThemePath)) return;
    const abort = new owner.AbortController(), signal = abort.signal;
    resources.text(publicationThemePath, signal).then(css => {if (!signal.aborted) setTheme(readPublicationTheme(css));})
      .catch(() => {if (!signal.aborted) setThemeFailed(true);});
    return () => abort.abort();
  }, [resources]);

  /** Reproject a spatial viewport when its padded tile changes, without laying out on pointer pixels. */
  function syncElasticWindow(next: Camera) {
    const {width, height} = graphSize.current;
    if (!namedCanvas || !width || !height) return;
    const bounds = elasticPublicationWindow(next, width, height);
    const current = currentCanvasWindow.current;
    if (current?.id === namedCanvas.id && bounds.x === current.bounds.x && bounds.y === current.bounds.y
      && bounds.width === current.bounds.width && bounds.height === current.bounds.height) return;
    const updated = {id: namedCanvas.id, bounds};
    currentCanvasWindow.current = updated;
    setCanvasWindow(updated);
  }

  /** Keep pan/zoom immediate while changing the mounted window only across coarse tiles. */
  function paint(next: Camera) {
    camera.current = next;
    if (group.current) group.current.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
    syncElasticWindow(next);
  }

  /** Fit the visible frames without zooming out to contain their hidden rows. */
  function fit() {
    const element = viewport.current;
    if (!element) return;
    if (elastic) {
      const {x, y, width, height} = elastic.bounds;
      const availableWidth = element.clientWidth - 44, availableHeight = element.clientHeight - 44;
      if (availableWidth <= 0 || availableHeight <= 0) return;
      const scale = Math.max(minimumElasticScale, Math.min(1, availableWidth / width, availableHeight / height));
      const centerX = width * scale <= availableWidth ? x + width / 2 : entry.bounds.x;
      const centerY = height * scale <= availableHeight ? y + height / 2 : entry.bounds.y;
      manuallyMoved.current = false;
      paint({x: -centerX * scale, y: -centerY * scale, scale});
      return;
    }
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    const include = (x: number, y: number, width: number, height: number) => {
      left = Math.min(left, x); right = Math.max(right, x + width);
      top = Math.min(top, y); bottom = Math.max(bottom, y + height);
    };
    for (const {bounds, strip} of scene.cards) {
      if (!strip) include(bounds.x - bounds.width / 2, bounds.y - bounds.height / 2, bounds.width, bounds.height);
    }
    for (const {x, y, width, height} of scene.strips.values()) include(x, y, width, height);
    manuallyMoved.current = false;
    if (element.clientWidth < narrowGraphWidth) {
      // Narrow child grids often extend mainly below the focus. Fit their actual bounds above the controls.
      const clearance = cameraActions.current ? cameraActions.current.offsetHeight + 10 : 0;
      const width = element.clientWidth - 32, height = element.clientHeight - 32 - clearance;
      const contentWidth = right - left, contentHeight = bottom - top;
      const scale = Math.max(.25, Math.min(1, width / contentWidth, height / contentHeight));
      const x = contentWidth * scale <= width ? (left + right) / 2 : entry.bounds.x;
      const y = contentHeight * scale <= height ? (top + bottom) / 2 : entry.bounds.y;
      paint({x: -x * scale, y: -y * scale - clearance / 2, scale});
      return;
    }
    const xExtent = Math.max(entry.bounds.x - left, right - entry.bounds.x);
    const yExtent = Math.max(entry.bounds.y - top, bottom - entry.bounds.y);
    const scale = Math.max(.25, Math.min(1, (element.clientWidth / 2 - 22) / xExtent, (element.clientHeight / 2 - 22) / yExtent));
    paint({x: -entry.bounds.x * scale, y: -entry.bounds.y * scale, scale});
  }

  /** Reveal a searched or keyboard-focused card only when it is wholly outside the viewport. */
  function revealElasticCard(bounds: ViewRect) {
    const {width, height} = graphSize.current;
    if (!width || !height) return;
    const {x, y, scale} = camera.current;
    if (Math.abs(bounds.x * scale + x) > (width + bounds.width * scale) / 2
      || Math.abs(bounds.y * scale + y) > (height + bounds.height * scale) / 2) {
      paint({x: -bounds.x * scale, y: -bounds.y * scale, scale});
    }
  }

  function adjust(anchor: ViewPoint, destination: ViewPoint, factor: number) {
    motion.cancel();
    hover.current?.clear();
    const {x, y, scale} = camera.current;
    const nextScale = Math.max(elastic ? minimumElasticScale : .25, Math.min(3, scale * factor));
    manuallyMoved.current = true;
    paint({x: destination.x - (anchor.x - x) * nextScale / scale, y: destination.y - (anchor.y - y) * nextScale / scale, scale: nextScale});
  }

  function zoom(factor: number) {
    adjust({x: 0, y: 0}, {x: 0, y: 0}, factor);
  }

  function position(element: HTMLDivElement, clientX: number, clientY: number) {
    const rect = element.getBoundingClientRect();
    return {x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2};
  }

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    graphSize.current = {width: element.clientWidth, height: element.clientHeight};
    if (!elastic || renderedCanvas.current !== namedCanvas || resetFit.current) fit();
    else if (renderedAttention.current !== attention) revealElasticCard(entry.bounds);
    resetFit.current = false;
    renderedCanvas.current = namedCanvas;
    renderedAttention.current = attention;
    if (elastic) motion.cancel();
    else motion.play(attention, camera.current.scale);
    if (focusCenter.current) {
      element.querySelector<HTMLElement>("[data-publication-center]")?.focus({preventScroll: true});
      focusCenter.current = false;
    }
    const onWheel = (event: WheelEvent) => {
      if (elasticResize.current) {event.preventDefault(); return;}
      if (withinStrip(event, element) || event.target instanceof Element && event.target.closest("[data-publication-text-content]")) return;
      event.preventDefault();
      const anchor = position(element, event.clientX, event.clientY);
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      adjust(anchor, anchor, Math.exp(-Math.max(-200, Math.min(200, delta)) / 350));
    };
    /** A clipped column keeps native scroll until the reader claims the two-finger gesture. */
    const onTouch = (event: TouchEvent) => {
      const state = pointerState.current;
      if (state.points.size > 0 && state.moved && event.cancelable) event.preventDefault();
    };
    const owner = element.ownerDocument.defaultView;
    const observer = owner ? new owner.ResizeObserver(() => {
      const wasVisible = graphSize.current.width > 0 && graphSize.current.height > 0;
      graphSize.current = {width: element.clientWidth, height: element.clientHeight};
      if (elastic && wasVisible) syncElasticWindow(camera.current);
      else if (!manuallyMoved.current) fit();
    }) : null;
    observer?.observe(element);
    element.addEventListener("wheel", onWheel, {passive: false});
    element.addEventListener("touchstart", onTouch, {passive: false});
    element.addEventListener("touchmove", onTouch, {passive: false});
    return () => {
      observer?.disconnect();
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchstart", onTouch);
      element.removeEventListener("touchmove", onTouch);
    };
  }, [publication, attention, view, showSiblings, mindMapState, childColumnLimit, elastic]);

  useLayoutEffect(() => () => {
    elasticDrag.current?.preview?.dispose();
    elasticDrag.current = undefined;
  }, [namedCanvas]);

  useLayoutEffect(() => () => {
    elasticResize.current?.preview?.dispose();
    elasticResize.current = undefined;
  }, [scene]);

  /** Start a temporary exploration without writing a Canvas identity to the public address. */
  function startExploration(id: NodeId): void {
    const canvas = temporaryPublicationCanvas(publication, id);
    if (!canvas) return;
    setCanvasEdits(previous => {
      if (!previous.has(canvas.id)) return previous;
      const next = new Map(previous);
      next.delete(canvas.id);
      return next;
    });
    setLocalAttention(undefined);
    navigation.activate({id, canvas: {view: "compass", canvas: undefined}});
    motion.cancel();
    setTemporaryCanvas(canvas);
    viewport.current?.focus({preventScroll: true});
    setCardMenu(null);
  }

  /** One local document per canvas, scoped to this reader mount. */
  function editElastic(change: (current: ReaderElasticEdits, existing?: ReaderElasticEdits) => ReaderElasticEdits) {
    if (!namedCanvas) return;
    setCanvasEdits(previous => {
      const existing = previous.get(namedCanvas.id);
      const current = existing ?? initialPublishedElastic(namedCanvas);
      const next = change(current, existing);
      return next === current ? previous : new Map(previous).set(namedCanvas.id, next);
    });
  }

  /** Restore the published positions and original membership together. */
  function resetElastic() {
    if (!namedCanvas) return;
    resetFit.current = true;
    setLocalAttention(undefined);
    setCanvasEdits(previous => {
      const next = new Map(previous);
      next.delete(namedCanvas.id);
      return next;
    });
  }

  function moveHistory(delta: -1 | 1) {
    setLocalAttention(undefined);
    navigation.move(delta);
  }

  function activate(id: NodeId, fromKeyboard: boolean) {
    const canvas = publication.published.get(id)?.url ? {sidecar: true} : undefined;
    if (namedCanvas && (temporaryCanvas || !namedCanvas.cards.some(card => card.node === id)) && elasticVisible.has(id)) {
      setLocalAttention({canvas: namedCanvas.id, base: savedAttention, id});
      if (canvas) navigation.changeCanvas(canvas);
      focusCenter.current = fromKeyboard;
      return;
    }
    setLocalAttention(undefined);
    if (navigation.activate({id, canvas}) && id !== attention) focusCenter.current = fromKeyboard;
  }

  /** Opening a named canvas retains the current thought if it belongs to that saved map. */
  function elasticDestination(canvas: PublishedElasticCanvas): PublicationLocation {
    const id = canvas.cards.some(card => card.node === attention) ? attention : publishedElasticEntry(canvas, publication.entry);
    return {id, fragment: id === attention ? navigation.attention.fragment : undefined,
      canvas: {view: "elastic", canvas: canvas.id}};
  }

  /** Return focus to the persistent header action when a Sidecar close button is removed. */
  function closeSidecar() {
    navigation.changeCanvas({sidecar: false});
    sidecarToggle.current?.focus();
  }

  /** Follow document or SVG links without changing the owning reader session. */
  function activateDocument(location: PublicationLocation) {
    setTemporaryCanvas(undefined);
    setLocalAttention(undefined);
    navigation.activate(location);
  }

  /** Build a public address for this mount's own entry page. */
  function page(): URL {
    const href = browser?.location.href ?? (resources && new URL("index.html", resources.siteURL).href);
    if (!href) throw new Error("Publication address unavailable");
    const url = new URL(href);
    // A content provider can use the original query to identify the local document.
    if (url.protocol !== "content:") url.search = "";
    url.hash = "";
    return url;
  }

  function showAddressMenu(id: NodeId, anchor: HTMLElement): void {
    setCardMenu(null);
    setCanvasMenu(null);
    setThemeMenu(null);
    setAddressCopied(false);
    setAddressMenu({id, anchor});
  }

  /** Card actions are reachable by touch, keyboard and the usual context-menu gesture. */
  function showCardMenu(card: string, anchor: HTMLElement) {
    setAddressMenu(null);
    setCanvasMenu(null);
    setThemeMenu(null);
    setCardMenu({anchor, card});
  }

  /** Canvas and node menus are mutually exclusive. Retain the real trigger for keyboard focus. */
  function showCanvasMenu(anchor: HTMLElement, point?: ViewPoint) {
    setCardMenu(null);
    setAddressMenu(null);
    setThemeMenu(null);
    hover.current?.clear();
    setCanvasMenu({anchor, point});
  }

  /** Pins and session history navigate through the same address as the canvas. */
  function trail(locations: readonly (PublicationLocation | PublicationPin)[], label: string, bottom = false) {
    return <nav className={`kplex-publication-trail ${bottom ? "kplex-publication-history" : "kplex-publication-pins"}`} aria-label={label}>
      <span>{label}</span>
      <ol ref={bottom ? historyList : undefined}>
        {locations.map(item => {
          const pinnedCanvas = "pinnedCanvas" in item ? item.pinnedCanvas : undefined;
          const location: PublicationLocation = "id" in item
            ? !bottom && namedCanvas ? {...item, canvas: {view: "compass"}} : item
            : elasticDestination(item.pinnedCanvas);
          const node = pinnedCanvas ? undefined : publication.published.get(location.id);
          const style = node?.style, iconIndex = style?.icon ?? node?.trailIcon;
          const icon = iconIndex === undefined ? undefined : publication.manifest?.icons?.[iconIndex];
          const current = pinnedCanvas ? namedCanvas?.id === pinnedCanvas.id : location.id === attention;
          const title = pinnedCanvas?.title ?? publication.nodes.get(location.id)?.name;
          return <li key={pinnedCanvas ? `canvas:${pinnedCanvas.id}` : location.id}>
            <a href={publicationAddress(page(), {...location, canvas: {...navigation.attention.canvas, ...location.canvas}}).href}
              data-publication-canvas-pin={pinnedCanvas?.id} aria-current={current ? "location" : undefined}
              style={{backgroundColor: style?.fill, color: style?.color, "--kplex-publication-trail-border": style?.stroke} as CSSProperties}
              onContextMenu={pinnedCanvas ? undefined : event => {event.preventDefault(); showAddressMenu(location.id, event.currentTarget);}}
              onClick={event => {
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                activateDocument(location);
              }}>{pinnedCanvas ? <PublicationGlyph icon="network" /> : icon && <PublicationIcon icon={icon} size={12} />}<span>{title}</span></a>
          </li>;
        })}
      </ol>
    </nav>;
  }

  /** Keep graph shortcuts while a focused column supports native scrolling keys. */
  function onKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.altKey) return;
    const direction = directionalKeys[event.key as keyof typeof directionalKeys];
    if (elastic && event.shiftKey && !event.ctrlKey && !event.metaKey && direction) {
      const target = event.target as HTMLElement;
      const id = target.dataset.publicationOccurrence;
      const card = id && scene.cardById.get(id);
      if (card && !elastic.textFolds.get(card.id)?.folded && !elasticResize.current && !pointerState.current.points.size) {
        event.preventDefault();
        const [x, y] = direction;
        const next = resizedElasticBounds(card.bounds, {x: 12 * x, y: 12 * y}, elasticResizeDirections.se, !card.node);
        editElastic(current => resizePublishedElastic(current, card.id, card.bounds, next));
        return;
      }
    }
    if (event.target === event.currentTarget && (event.key === "ContextMenu" || event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      const {left, top} = event.currentTarget.getBoundingClientRect();
      showCanvasMenu(event.currentTarget, {x: left + 12, y: top + 12});
      return;
    }
    if ((event.target as HTMLElement).matches?.(stripScrollSelector) &&
      ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) return;
    if (event.key === "Home" || event.key === "0") {motion.cancel(); fit();}
    else if (event.key === "+" || event.key === "=") zoom(1.25);
    else if (event.key === "-") zoom(.8);
    else if (Object.prototype.hasOwnProperty.call(directionalKeys, event.key)) {
      const [x, y] = directionalKeys[event.key as keyof typeof directionalKeys];
      const cards = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-publication-node]"));
      const target = cards.find(card => card === event.target)?.dataset.publicationOccurrence;
      const origin = publicationCardBounds(scene, target ? scene.cardById.get(target) ?? entry : entry, scrolls);
      let nearest = -1, distance = Infinity;
      for (const [index, card] of cards.entries()) {
        const bounds = publicationCardBounds(scene, scene.cardById.get(card.dataset.publicationOccurrence!)!, scrolls);
        const dx = bounds.x - origin.x, dy = bounds.y - origin.y;
        const forward = dx * x + dy * y;
        const weight = forward + 2 * Math.abs(dx * y - dy * x);
        if (forward > 0 && weight < distance) {nearest = index; distance = weight;}
      }
      const next = cards[nearest];
      if (elastic && next?.dataset.publicationOccurrence) revealElasticCard(scene.cardById.get(next.dataset.publicationOccurrence)!.bounds);
      next?.focus({preventScroll: !next.closest(stripScrollSelector)});
    } else return;
    event.preventDefault();
  }

  /** Track the physical gate under the pointer separately from its card. */
  function onPointerOver(event: ReactPointerEvent<HTMLDivElement>) {
    const Element = event.currentTarget.ownerDocument.defaultView?.Element;
    if (!Element || !(event.target instanceof Element) || pointerState.current.points.size || elasticResize.current) return;
    const occurrence = event.target.closest("[data-publication-occurrence]")?.getAttribute("data-publication-occurrence");
    const port = event.target.closest("[data-kplex-gate]")?.getAttribute("data-kplex-gate") ?? undefined;
    if (occurrence) hover.current?.enter({occurrence, port}, event);
    else hover.current?.clear();
  }

  /** Take over from an independently scrolling column only when a second finger joins. */
  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || elasticResize.current) return;
    if (canvasMenu) setCanvasMenu(null);
    if (addressMenu) setAddressMenu(null);
    if (cardMenu) setCardMenu(null);
    const state = pointerState.current;
    if (!state.points.size) state.moved = false;
    const target = event.target as Element;
    if (target.closest("[data-publication-card-controls]")) return;
    const handle = target.closest<HTMLElement>("[data-publication-resize]");
    if (handle) {
      const direction = elasticResizeDirections[handle.dataset.publicationResize as keyof typeof elasticResizeDirections];
      const element = handle.closest<HTMLElement>("[data-publication-occurrence]");
      const card = element && scene.cardById.get(element.dataset.publicationOccurrence ?? "");
      if (!namedCanvas || !card || !direction || state.points.size) return;
      event.preventDefault();
      element.focus({preventScroll: true});
      state.moved = true;
      capturePointer(event.currentTarget, event.pointerId);
      hover.current?.clear();
      elasticResize.current = {canvas: namedCanvas.id, card: card.id, edits, pointer: event.pointerId, direction,
        origin: {x: event.clientX, y: event.clientY}, scale: camera.current.scale, start: card.bounds, text: !card.node,
        preview: beginElasticResize(event.currentTarget, scene, card.id)};
      return;
    }
    const textScroll = target.closest("[data-publication-text-content]");
    const inStrip = withinStrip(event, event.currentTarget) || Boolean(textScroll && event.pointerType === "touch");
    if (inStrip && event.pointerType !== "touch") return;
    if (state.points.size >= 2) return;
    const point = {...position(event.currentTarget, event.clientX, event.clientY), inStrip};
    if (state.points.size === 0) {
      state.origin = point;
      const touchCard = event.pointerType === "touch" && target.closest<HTMLElement>("[data-publication-node]");
      if (touchCard) state.cardTap = {pointer: event.pointerId, target: touchCard,
        origin: {x: event.clientX, y: event.clientY}, started: event.timeStamp, cancelled: false};
      const element = namedCanvas && target.closest<HTMLElement>("[data-publication-occurrence]");
      const card = element && scene.cardById.get(element.dataset.publicationOccurrence ?? "");
      const depth = event.pointerType !== "touch" && event.shiftKey ? event.ctrlKey || event.metaKey ? 2 : 1 : 0;
      if (namedCanvas && card && !(textScroll && event.pointerType === "touch")) elasticDrag.current = {canvas: namedCanvas.id, card: card.id, edits, depth,
        pointer: event.pointerId, origin: point, scale: camera.current.scale};
    }
    state.points.set(event.pointerId, point);
    if (event.pointerType === "touch" && state.points.size === 2) {
      finishCardDrag(false);
      state.moved = true;
      event.preventDefault();
      for (const id of state.points.keys()) capturePointer(event.currentTarget, id);
    }
  }

  /** Capture to the viewport so a clipped card can leave the scene during zoom. */
  function capturePointer(element: HTMLDivElement, id: number) {
    try {element.setPointerCapture(id);} catch { /* Continue with events delivered by native capture. */ }
  }

  function resizedAtPointer(resize: ElasticResize, event: ReactPointerEvent<HTMLDivElement>): ViewRect {
    const delta = {x: (event.clientX - resize.origin.x) / resize.scale, y: (event.clientY - resize.origin.y) / resize.scale};
    return resizedElasticBounds(resize.start, delta, resize.direction, resize.text);
  }

  /** Move the camera around the current contact midpoint while retaining native one-finger scroll. */
  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const resize = elasticResize.current;
    if (resize?.pointer === event.pointerId) {
      resize.preview?.move(resizedAtPointer(resize, event));
      return;
    }
    const state = pointerState.current;
    const current = state.points.get(event.pointerId);
    if (!current) return;
    const tap = state.cardTap;
    if (tap?.pointer === event.pointerId && Math.hypot(event.clientX - tap.origin.x, event.clientY - tap.origin.y) >= cardTapSlop) {
      tap.cancelled = true;
    }
    const [first, second] = state.points.values();
    const previous = gesture(first, second);
    const point = {...position(event.currentTarget, event.clientX, event.clientY), inStrip: current.inStrip};
    state.points.set(event.pointerId, point);
    const [nextFirst, nextSecond] = state.points.values();
    const next = gesture(nextFirst, nextSecond);
    const drag = elasticDrag.current;
    if (drag?.pointer === event.pointerId && !nextSecond) {
      const x = point.x - drag.origin.x, y = point.y - drag.origin.y;
      if (!drag.delta && Math.hypot(x, y) < cardTapSlop) return;
      if (!drag.delta) {
        state.moved = true;
        capturePointer(event.currentTarget, event.pointerId);
        if (scene.elasticDocument && drag.edits === edits) {
          drag.plan = planElasticMovement(scene.elasticDocument, drag.card, drag.depth, 1, drag.depth === 0 ? undefined : {
            projected: scene.projection.edges.filter(edge => edge.kind === "semantic"),
            presents: id => elasticVisible.has(id),
          });
          drag.preview = beginElasticDrag(event.currentTarget, scene, drag.plan);
        }
        hover.current?.clear();
      }
      drag.delta = {x: x / drag.scale, y: y / drag.scale};
      drag.preview?.move(drag.delta);
      return;
    }
    if (!nextSecond && current.inStrip && !state.moved) return;
    if (!state.moved && !nextSecond && state.origin && Math.hypot(point.x - state.origin.x, point.y - state.origin.y) < cardTapSlop) return;
    if (!state.moved) {
      state.moved = true;
      for (const id of state.points.keys()) capturePointer(event.currentTarget, id);
    } else if (!event.currentTarget.hasPointerCapture(event.pointerId)) capturePointer(event.currentTarget, event.pointerId);
    adjust(previous, next, next.distance / previous.distance);
  }

  /** Complete an owned stationary tap before any optional compatibility click. */
  function onPointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    const resize = elasticResize.current;
    if (resize?.pointer === event.pointerId) {
      elasticResize.current = undefined;
      resize.preview?.dispose();
      if (event.type === "pointerup" && resize.canvas === namedCanvas?.id) {
        const next = resizedAtPointer(resize, event);
        editElastic((current, existing) => existing === resize.edits ? resizePublishedElastic(current, resize.card, resize.start, next) : current);
      }
    }
    const state = pointerState.current;
    const released = event.type === "pointerup";
    state.points.delete(event.pointerId);
    if (elasticDrag.current?.pointer === event.pointerId) finishCardDrag(released);
    const tap = state.cardTap;
    if (tap?.pointer !== event.pointerId) return;
    state.cardTap = undefined;
    const stationary = !state.moved && !tap.cancelled && !state.points.size
      && Math.hypot(event.clientX - tap.origin.x, event.clientY - tap.origin.y) < cardTapSlop;
    // A native follow-up click must never activate either a completed tap or a cancelled press.
    state.moved = true;
    if (!released || !stationary || event.timeStamp - tap.started >= cardTapHold) return;
    const hit = tap.target.ownerDocument.elementFromPoint(event.clientX, event.clientY);
    const id = scene.cardById.get(tap.target.dataset.publicationOccurrence ?? "")?.node?.id;
    if (id && tap.target.contains(hit)) activate(id, false);
  }

  /** Clear both captured preview and pointer state on cancellation, pinch or a completed move. */
  function finishCardDrag(commit: boolean) {
    const drag = elasticDrag.current;
    elasticDrag.current = undefined;
    drag?.preview?.dispose();
    if (commit && drag?.delta && drag.plan?.length && drag.canvas === namedCanvas?.id) {
      const positions = elasticMovementPositions(drag.plan, drag.delta);
      editElastic((current, existing) => existing === drag.edits ? movePublishedElastic(current, positions) : current);
    }
  }

  const body = publication.body(attention);
  const menuCard = cardMenu && scene.cardById.get(cardMenu.card);
  const menuNode = menuCard ? menuCard.node?.id : undefined;
  const toggleSiblings = () => navigation.changeCanvas({siblings: !showSiblings});
  const siblingsControl = <PublicationControl icon="network" label={compassControls.showSiblings} data-publication-siblings-toggle
    title={showSiblings ? compassControls.hideSiblings : compassControls.showSiblings} aria-pressed={showSiblings} onClick={toggleSiblings} />;
  const graphControls = <>
    {view === "compass" && siblingsControl}
    <PublicationControl icon="minus" label={compassControls.zoomOut} onClick={() => zoom(.8)} />
    <PublicationControl icon="plus" label={compassControls.zoomIn} onClick={() => zoom(1.25)} />
    <PublicationControl icon="maximize" label={compassControls.fit} onClick={() => {motion.cancel(); fit();}} />
    <PublicationControl icon="ellipsis" label={compassControls.graphOptions} aria-haspopup="menu" aria-expanded={Boolean(canvasMenu)}
      onClick={event => showCanvasMenu(event.currentTarget)} />
  </>;
  /** Paint the same card in world coordinates or relative to its scroll content. */
  function renderCard(card: typeof scene.cards[number], panel?: PublicationStripBounds) {
    const bounds = panel ? {...card.bounds, x: card.bounds.x - panel.x, y: card.bounds.y - panel.contentTop} : card.bounds;
    const node = card.node;
    const fold = elastic?.textFolds.get(card.id);
    const handles = elastic && !fold?.folded && resizeEdges.map(edge => <span key={edge} aria-hidden="true" data-publication-resize={edge} />);
    if (!node) {
      const text = canvasTexts.get(card.id) ?? "";
      return <PlexNodeCard key={card.id} bounds={bounds} semanticRole={card.role}
        className={"kplex-elastic-text-card is-spatial-card" + (fold?.folded ? " is-text-folded" : "")} data-publication-occurrence={card.id}
        data-publication-center={card.center || undefined} role="group" aria-label={compassControls.elasticTextCard} tabIndex={0}
        aria-keyshortcuts={handles ? resizeShortcut : undefined}
        onContextMenu={event => {event.preventDefault(); showCardMenu(card.id, event.currentTarget);}}>
        <header className="kplex-elastic-text-header">
          {fold?.folded ? <CanvasTextContent html={text} summary /> : <span className="kplex-elastic-text-heading">{compassControls.elasticTextCard}</span>}
          <div className="kplex-publication-text-controls" data-publication-card-controls>
            {fold && <PublicationControl icon={fold.folded ? "chevron-right" : "chevron-down"}
              label={fold.folded ? "Unfold canvas-only note" : "Fold canvas-only note"} aria-expanded={!fold.folded}
              onClick={() => editElastic(current => togglePublishedText(current, card.id))} />}
            <PublicationControl icon="ellipsis" label={compassControls.elasticCardActions} aria-haspopup="menu"
              aria-expanded={cardMenu?.card === card.id} onClick={event => showCardMenu(card.id, event.currentTarget)} />
          </div>
        </header>
        {!fold?.folded && <CanvasTextContent html={text} resources={resources} />}
        {handles}
      </PlexNodeCard>;
    }
    const icons = publication.manifest?.icons;
    const icon = card.style?.icon != null ? icons?.[card.style.icon] : undefined;
    return <Fragment key={`${card.id}:${node.id}`}><PlexNodeCard bounds={bounds} semanticRole={card.role}
      className={[emphasis(highlightedCards.has(card.id)).trim(), elastic ? "is-spatial-card" : "",
        elastic && card.center ? "is-selected" : "",
        elastic && !elastic.presentation.alwaysShowGates ? "has-contextual-gates" : ""].filter(Boolean).join(" ")}
      data-publication-node={node.id} data-publication-occurrence={card.id} data-publication-center={card.center || undefined}
      role="button" tabIndex={0} aria-label={node.name} aria-current={card.center || undefined}
      aria-keyshortcuts={handles ? resizeShortcut : undefined}
      style={{fontSize: card.fontSize, backgroundColor: card.style?.fill, borderColor: card.style?.stroke, color: card.style?.color,
        ...(elastic ? {borderRadius: card.radius, borderWidth: card.style.strokeWidth} : {}),
        "--kplex-gate-size": `${card.gateSize}px`, "--kplex-gate-fill": card.style?.gate} as CSSProperties}
      onClick={/** Activate the painted thought in this reader. */ event => activate(node.id, event.detail === 0)}
      onContextMenu={event => {
        event.preventDefault();
        if (elastic || !resources) showCardMenu(card.id, event.currentTarget);
        else showAddressMenu(node.id, event.currentTarget);
      }}
      onKeyDown={/** Keep keyboard activation equivalent to a primary click. */ event => {
        if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") {
          event.preventDefault();
          if (elastic || !resources) showCardMenu(card.id, event.currentTarget);
          else showAddressMenu(node.id, event.currentTarget);
        } else if (event.key === "Enter" || event.key === " ") {event.preventDefault(); activate(node.id, true);}
      }}>
      <PlexNodeLabel wrap={scene.wrap}>
        {icon && <PublicationIcon icon={icon} size={card.center ? 18 : card.role === "sibling" ? 9 : 13} className="kplex-publication-node-icon" />}
        <PlexNodeText label={node.name} maximum={elastic ? card.style.maxLabelLength ?? node.maxLabelLength : node.maxLabelLength} center={card.center} />
      </PlexNodeLabel>
      {card.gates.map(/** Gates describe this card's published incidence. */ ({side, count}) =>
        <PlexGate key={side} side={side} connected={count > 0} count={count ? String(count) : null}
          highlighted={highlightedEdges.size > 0 && hovered?.occurrence === card.id && hovered.port === side} aria-hidden="true" />)}
      {handles}
    </PlexNodeCard>
    {elastic && <div className="kplex-publication-card-controls" data-publication-card-controls
      style={{left: bounds.x + bounds.width / 2 - 12, top: bounds.y + bounds.height / 2 + 3}}>
      {publishedElasticCanExpand(publication, elasticVisible, node.id) &&
        <PublicationControl icon="plus" data-publication-expand-card={card.id} label={compassControls.elasticAddNeighbors}
          onClick={() => editElastic(current => expandPublishedElastic(publication, current, card.id))} />}
      <PublicationControl icon="ellipsis" label={compassControls.elasticCardActions} aria-haspopup="menu" aria-expanded={cardMenu?.card === card.id}
        onClick={event => showCardMenu(card.id, event.currentTarget)} />
    </div>}
    {card.branch?.canExpand && <button type="button" className="kplex-publication-branch" aria-expanded={card.branch.expanded}
      aria-label={`${card.branch.expanded ? compassControls.collapseBranch : compassControls.expandBranch} · ${node.name}`}
      style={{left: bounds.x + 16, top: bounds.y + bounds.height / 2 + 3}}
      onClick={() => setMindMapState(current => reduceMindMap(current, scene.projection, {kind: "toggle", occurrenceId: card.id}) ?? current)}>
      {card.branch.expanded ? "−" : "+"}
    </button>}</Fragment>;
  }
  const canvas = <div ref={viewport} className="kplex-publication-viewport" role="group" aria-label={viewLabel} tabIndex={0}
      data-publication-elastic={namedCanvas?.id}
      onKeyDown={onKey} onPointerOver={onPointerOver} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
      onLostPointerCapture={/** Transferring a card's implicit capture to the viewport keeps that contact live. */ event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) onPointerEnd(event);
      }}
      onContextMenuCapture={/** A context-menu gesture retires the pending tap before the card opens its menu. */ () => {
        const tap = pointerState.current.cardTap;
        if (tap) tap.cancelled = true;
      }}
      onContextMenu={event => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        showCanvasMenu(event.currentTarget, {x: event.clientX, y: event.clientY});
      }}
      onPointerLeave={event => {hover.current?.clear(); if (!event.currentTarget.hasPointerCapture(event.pointerId)) onPointerEnd(event);}}
      onClickCapture={/** A completed graph gesture or explicit tap cannot also activate through a click. */ event => {
        if (event.detail && pointerState.current.moved) {
          event.stopPropagation(); pointerState.current.moved = false;
        }
      }}>
      <div className="kplex-camera" ref={group}>
        <svg className="kplex-links" width="3200" height="2400" viewBox="-1600 -1200 3200 2400" aria-hidden="true">
          <PlexArrowMarkers prefix={markerPrefix} />
          {routes.map(({edge, route}) => {
            const {id, source, target, label, stroke, strokeWidth, startHead, endHead} = edge;
            return <g key={id} className={`kplex-edge${emphasis(highlightedEdges.has(id))}`} data-publication-source={source} data-publication-target={target}
              data-publication-elastic-edge={elastic ? id : undefined}
              data-publication-crosslink={edge.crossLink || undefined}>
              <PlexConnectorStroke d={route.d} stroke={stroke ?? "var(--kplex-publication-link)"} strokeWidth={strokeWidth ?? 1.2}
                markerStart={plexMarker(startHead, markerPrefix)} markerEnd={plexMarker(endHead, markerPrefix)} />
              {showOntology && <PlexConnectorLabel label={label} midpoint={route.midpoint} fontSize={edge.labelSize}
                color={edge.labelColor ?? "var(--text-muted)"} background="var(--background-primary)" />}
            </g>;
          })}
        </svg>
        <div className="kplex-nodes">
          {scene.cards.map(card => card.strip ? null : renderCard(card))}
        </div>
        {[...scene.strips].map(([id, panel]) =>
          <PublicationScrollStrip key={JSON.stringify([attention, id])} id={id} panel={panel} start={scrolls[id] ?? panel.initialScrollTop}
            label={id === "left" && publication.manifest?.appearance?.geometry?.lateralArrangement === "left" ? compassControls.lateral : stripLabels[id]}
            onScroll={top => setStripScroll(previous => {
              const offsets = previous?.attention === attention ? previous.offsets : emptyScroll;
              return offsets[id] === top ? previous : {attention, offsets: {...offsets, [id]: top}};
            })}>
            {scene.cards.map(card => card.strip === id ? renderCard(card, panel) : null)}
          </PublicationScrollStrip>)}
      </div>
      <div className="kplex-publication-exits" ref={exitLayer} aria-hidden="true" />
    </div>;
  const menuShortId = addressMenu ? shortPublicationId(publication, addressMenu.id) : undefined;
  const copyLocation = addressMenu && {id: addressMenu.id, canvas: {...settings, theme: themeChoice}};
  const colorStyle = exportedMode === "both" ? selectPublicationTheme(theme, colorMode)
    : exportedMode ? {...theme, colorScheme: colorMode} : theme;
  return <main ref={reader} className={`kplex-publication${resources ? " kplex-publication-production" : ""}`} style={colorStyle}
    onKeyDown={browser ? undefined : event => readerKey.current(event.nativeEvent)}>
    <header className="kplex-publication-header">
      <div className="kplex-publication-heading"><PublicationBrand /><h1>{publication.title}</h1>
        {namedCanvas && <span className="kplex-publication-canvas-name" title={namedCanvas.title}>{namedCanvas.title}</span>}
      </div>
      <div className="kplex-publication-controls">
        <PublicationControl icon="arrow-left" label={compassControls.back} onClick={() => moveHistory(-1)} disabled={!navigation.canGoBack}
          aria-keyshortcuts={shortcuts.back} title={compassControls.backTooltip} />
        <PublicationControl icon="arrow-right" label={compassControls.forward} onClick={() => moveHistory(1)} disabled={!navigation.canGoForward}
          aria-keyshortcuts={shortcuts.forward} title={compassControls.forwardTooltip} />
        {resources ? <PublicationControl ref={sidecarToggle} icon={dockIcons[dock]} label={sidecarOpen ? compassControls.hideSidecar : compassControls.showSidecar}
          aria-expanded={sidecarOpen} aria-controls={`sidecar-${captionId}`}
          aria-keyshortcuts={shortcuts.sidecar} title={sidecarOpen ? compassControls.hideSidecarTooltip : compassControls.showSidecarTooltip}
          onClick={toggleSidecar} /> : graphControls}
        {exportedMode === "both" && <PublicationControl icon={themeIcon} label={readerThemeControls.trigger(themeName)}
          aria-haspopup="menu" aria-expanded={Boolean(themeMenu)} onClick={event => {
            setCanvasMenu(null);
            setAddressMenu(null);
            setCardMenu(null);
            setThemeMenu(themeMenu ? null : event.currentTarget);
          }} />}
      </div>
      {resources && <PublicationTools publication={publication} resources={resources} page={page} searchFocus={searchFocus} onChoose={activateDocument} />}
      {resources && pins.length ? trail(pins, compassControls.pins) : null}
    </header>
    {resources ? <PublicationWorkspace sidecarId={`sidecar-${captionId}`} sidecarOpen={sidecarOpen}
      dock={dock} canDockLaterally={canDockLaterally} onDock={dock => navigation.changeCanvas({dock})}
      canvas={<div className="kplex-publication-canvas">
        {canvas}
        <div ref={cameraActions} className="kplex-publication-controls kplex-publication-camera-actions">{graphControls}</div>
        <div className="kplex-publication-status" aria-live="polite">
          {navigation.addressProblem && <p>{navigation.addressProblem === "ambiguous"
            ? compassControls.ambiguousAddress : compassControls.nodeUnavailable}</p>}
          {scene.truncated && <p>{compassControls.sceneLimited}</p>}
          {themeFailed && <p>{compassControls.themeUnavailable}</p>}
          {addressCopied && <p>{compassControls.addressCopied}</p>}
        </div>
      </div>}
      renderSidecar={/** Keep the same document instance when layout alone changes. */ (dock, switchDock) =>
        <PublicationSidecar publication={publication} resources={resources} id={`sidecar-${captionId}`} contentScope={`${markerPrefix}-document`}
          location={savedAttention === attention ? navigation.attention : {id: attention, canvas: navigation.attention.canvas}}
          colorMode={colorMode} onClose={closeSidecar} onNavigate={activateDocument} dock={dock} onSwitchDock={switchDock} />}
    /> : <>
      {canvas}
      <section className="kplex-publication-note" aria-labelledby={captionId} aria-live="polite">
        <h2 id={captionId}>{entry.node?.name ?? namedCanvas?.title}</h2>
        {body && <p>{body}</p>}
      </section>
    </>}
    {resources && navigation.visits.length > 1 && trail(navigation.visits, compassControls.history, true)}
    {themeMenu && <PublicationCanvasMenu anchor={themeMenu} variant="theme" onDismiss={() => setThemeMenu(null)}
      choices={toolbarThemes.map(([theme, label, icon]) => ({label, icon, kind: "menuitemradio", checked: themeChoice === theme,
        select: () => navigation.changeCanvas({theme})}))} />}
    {canvasMenu && <PublicationCanvasMenu anchor={canvasMenu.anchor} point={canvasMenu.point} onDismiss={() => setCanvasMenu(null)}
      choices={[
        {label: compassControls.view, kind: "menuitemradio", checked: !namedCanvas && view !== "mindmap", select: () => {setTemporaryCanvas(undefined); navigation.changeCanvas({view: "compass"});}},
        {label: compassControls.mindMap, kind: "menuitemradio", checked: view === "mindmap", select: () => {setTemporaryCanvas(undefined); navigation.changeCanvas({view: "mindmap"});}},
        ...(publication.manifest?.canvases?.length ? [{label: compassControls.elastic,
          choices: publication.manifest.canvases.map(canvas => ({id: canvas.id, label: canvas.title, kind: "menuitemradio" as const,
            checked: namedCanvas?.id === canvas.id, select: () => activateDocument(elasticDestination(canvas))})),
        }] : []),
        {label: compassControls.crossLinks, kind: "menuitemcheckbox", checked: showCrossLinks, select: () => navigation.changeCanvas({crosslinks: !showCrossLinks})},
        ...(edits ? [{label: compassControls.elasticReset, kind: "menuitem" as const, select: resetElastic}] : []),
        ...(view === "compass" ? [{label: compassControls.showSiblings, kind: "menuitemcheckbox" as const, checked: showSiblings, select: toggleSiblings}] : []),
        {label: compassControls.linkOntology, kind: "menuitemcheckbox", checked: showOntology, select: () => navigation.changeCanvas({ontology: !showOntology})},
        ...(resources ? [{label: compassControls.sidecar, choices: [
          {label: compassControls.sidecarHide, kind: "menuitemradio" as const, checked: !sidecarOpen,
            select: () => navigation.changeCanvas({sidecar: false})},
          ...dockChoices.filter(([choice]) => canDockLaterally || choice === "bottom").map(([choice, label]) => ({
            label, kind: "menuitemradio" as const, checked: sidecarOpen && dock === choice,
            select: () => navigation.changeCanvas(canDockLaterally ? {dock: choice, sidecar: true} : {sidecar: true})})),
        ]}] : []),
        ...(exportedMode === "both" ? [{label: compassControls.theme, choices: toolbarThemes.map(([theme, label, icon]) => ({
          label: theme === "system" ? readerThemeControls.system : label, icon, kind: "menuitemradio" as const,
          checked: themeChoice === theme, select: () => navigation.changeCanvas({theme}),
        }))}] : []),
        {label: compassControls.about, choices: publicationResourceLinks},
      ]} />}
    {cardMenu && menuCard && <PublicationCanvasMenu anchor={cardMenu.anchor} onDismiss={() => setCardMenu(null)}
      choices={[
        ...(menuNode ? [{label: compassControls.startExploration, kind: "menuitem" as const, select: () => startExploration(menuNode)}] : []),
        ...(elastic && menuNode && publishedElasticCanExpand(publication, elasticVisible, menuNode) ? [{
          label: compassControls.elasticAddNeighbors, kind: "menuitem" as const,
          select: () => editElastic(current => expandPublishedElastic(publication, current, menuCard.id)),
        }] : []),
        ...((elastic?.document.members.size ?? 0) > 1 ? [{
          label: compassControls.elasticHideCard, kind: "menuitem" as const, select: () => {
            viewport.current?.focus({preventScroll: true});
            editElastic(current => hidePublishedElastic(current, menuCard.id));
          },
        }] : []),
        ...(resources && menuNode ? [{label: compassControls.copyAddress, kind: "menuitem" as const,
          select: () => showAddressMenu(menuNode, cardMenu.anchor)}] : []),
      ]} />}
    {resources && addressMenu && copyLocation && <PublicationAddressMenu key={addressMenu.id} anchor={addressMenu.anchor}
      address={publicationAddress(page(), copyLocation).href}
      shortAddress={menuShortId && publicationAddress(page(), copyLocation, menuShortId).href}
      onExplore={() => startExploration(addressMenu.id)}
      onDismiss={restoreFocus => {
        setAddressMenu(null);
        if (restoreFocus && addressMenu.anchor.isConnected) addressMenu.anchor.focus({preventScroll: true});
      }} onCopied={() => setAddressCopied(true)} />}
  </main>;
}
