/** Keep location/history ownership inside one reader. Only the standalone reader receives a window. */
import {useEffect, useRef, useState} from "react";
import type {NodeId} from "../core/graph/model";
import {readCanvasSettings, sameCanvasSettings, writeCanvasSettings} from "./canvasSettings";
import type {PublicationCanvasSettings} from "../core/plex/publicationCanvas";
import {publicationIdMatches, type Publication} from "./publication";
import {publishedElasticCanvas, publishedElasticEntry} from "./elasticPublication";

export type PublicationLocation = Readonly<{id: NodeId; fragment?: string; canvas?: Partial<PublicationCanvasSettings>}>;
type AddressProblem = "missing" | "ambiguous";
type NavigationState = Readonly<{
  entries: readonly PublicationLocation[];
  index: number;
  addressProblem?: AddressProblem;
  visits: readonly PublicationLocation[];
  browser?: BrowserPosition;
}>;
type BrowserPosition = Readonly<{position: number; last: number}>;
const maximumVisits = 80;

/** Revisit moves a thought to the latest slot while keeping a bounded session trail. */
function visit(previous: readonly PublicationLocation[], location: PublicationLocation): readonly PublicationLocation[] {
  return [...previous.filter(entry => entry.id !== location.id), location].slice(-maximumVisits);
}

/** Decode bounded printable fragments without throwing for malformed addresses. */
function decodeFragment(value: string): string | undefined {
  try {
    const fragment = decodeURIComponent(value.replace(/^#/, ""));
    return fragment.length <= 200 && !/\p{Cc}/u.test(fragment) ? fragment || undefined : undefined;
  } catch {
    return undefined;
  }
}

/** Preserve explicit note navigation when its target is outside the named canvas. */
function bindCanvas(publication: Publication, location: PublicationLocation, openEntry = false): PublicationLocation {
  const defaults = publication.manifest?.canvasDefaults;
  const view = location.canvas?.view ?? defaults?.view;
  if (view !== "elastic") {
    return location.canvas?.canvas === undefined ? location : {...location, canvas: {...location.canvas, canvas: undefined}};
  }
  const canvas = publishedElasticCanvas(publication, location.canvas?.canvas ?? defaults?.canvas);
  if (canvas && (openEntry || canvas.cards.some(card => card.node === location.id)
    || location.id === publication.entry && canvas.cards.every(card => card.node === undefined))) {
    return {...location, id: openEntry ? publishedElasticEntry(canvas, publication.entry) : location.id,
      canvas: {...location.canvas, view, canvas: canvas.id}};
  }
  return {...location, canvas: {...location.canvas, view: "compass", canvas: undefined}};
}

/** Keep local file and content-provider addresses on the originally opened document. */
export function usesOfflineAddress(url: Pick<URL, "protocol">): boolean {
  return url.protocol === "file:" || url.protocol === "content:";
}

/** Read the public URL with a non-disclosing fallback for a missing ID. */
function locationFrom(publication: Publication, url: URL, useSiteDefaults = true): {
  location: PublicationLocation; addressProblem?: AddressProblem; matches: readonly NodeId[];
} {
  const local = usesOfflineAddress(url) && url.hash.startsWith("#node=") ? new URLSearchParams(url.hash.slice(1)) : null;
  const raw = local ? local.get("node") : url.searchParams.get("node") ?? url.searchParams.get("node-id");
  const matches = raw === null ? [] : publicationIdMatches(publication, raw);
  const id = matches.length === 1 ? matches[0] : undefined;
  const fragment = local ? decodeFragment(encodeURIComponent(local.get("fragment") ?? "")) : decodeFragment(url.hash);
  const canvas = readCanvasSettings(url.searchParams, local);
  const location = {id: id ?? publication.entry, fragment: id || raw === null ? fragment : undefined, canvas};
  return {location: useSiteDefaults || canvas.view !== undefined ? bindCanvas(publication, location, raw === null) : location,
    addressProblem: raw === null || id ? undefined : matches.length ? "ambiguous" : "missing", matches};
}

/** File navigation can update its fragment without changing the opened file URL. */
export function offlineNodeAddress(id: string, fragment: string, canvas?: Partial<PublicationCanvasSettings>): string {
  const parts = new URLSearchParams({node: id});
  if (fragment) parts.set("fragment", fragment);
  writeCanvasSettings(parts, canvas);
  return `#${parts}`;
}

/** Admit a document or diagram link only when it refers to this publication and a known public thought. */
export function documentDestination(raw: string, site: URL, publication: Publication, currentId: NodeId): PublicationLocation | undefined {
  try {
    const url = new URL(raw, site);
    if (url.protocol !== site.protocol || url.host !== site.host || url.origin !== site.origin
      || url.pathname !== site.pathname && url.pathname !== `${site.pathname}index.html`) return undefined;
    if (raw.startsWith("#node=") && usesOfflineAddress(site)) {
      const {location, addressProblem} = locationFrom(publication, url, false);
      return addressProblem ? undefined : location;
    }
    if (raw.startsWith("#")) return {id: currentId, fragment: decodeFragment(url.hash)};
    const value = url.searchParams.get("node") ?? url.searchParams.get("node-id");
    if (!value) return undefined;
    const {location, addressProblem} = locationFrom(publication, url, false);
    return addressProblem ? undefined : location;
  } catch {
    return undefined;
  }
}

/** Use the reader's actual path for both nested websites and offline HTML files. */
export function publicationAddress(base: URL, location: PublicationLocation, id: string = location.id): URL {
  const url = new URL(base);
  if (usesOfflineAddress(url)) {
    url.hash = offlineNodeAddress(id, location.fragment ?? "", location.canvas);
    return url;
  }
  url.searchParams.delete("node-id");
  url.searchParams.set("node", id);
  writeCanvasSettings(url.searchParams, location.canvas);
  url.hash = location.fragment ? encodeURIComponent(location.fragment) : "";
  return url;
}

/** Inspect same-publication links, including collisions the address field can disambiguate. */
export function readPublicationAddress(raw: string, base: URL, publication: Publication): ReturnType<typeof locationFrom> | undefined {
  try {
    const url = new URL(raw, base);
    if (url.protocol !== base.protocol || url.host !== base.host || url.origin !== base.origin || url.username || url.password) return undefined;
    const page = (path: string) => path.endsWith("/") ? path + "index.html" : path;
    if (page(url.pathname) !== page(base.pathname)
      || !(url.searchParams.has("node") || url.searchParams.has("node-id") || usesOfflineAddress(url) && url.hash.startsWith("#node="))) return undefined;
    return locationFrom(publication, url, false);
  } catch {
    return undefined;
  }
}

/** Distinguish this publication's cloned history markers from host or previous document state. */
function readBrowserPosition(entry: unknown, publicationId: string): BrowserPosition | null {
  if (!entry || typeof entry !== "object" || !("kplexPublication" in entry) || entry.kplexPublication !== publicationId
    || !("position" in entry) || typeof entry.position !== "number" || !Number.isSafeInteger(entry.position) || entry.position < 0
    || !("last" in entry) || typeof entry.last !== "number" || !Number.isSafeInteger(entry.last) || entry.last < entry.position) return null;
  return {position: entry.position, last: entry.last};
}

/** File previews can deny History API writes while the reader remains interactive. */
function writeBrowserHistory(history: History, method: "pushState" | "replaceState", marker: object, url?: URL): boolean {
  try {
    history[method](marker, "", url);
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "SecurityError") return false;
    throw error;
  }
}

/** Treat reload/native history as browser navigation and embedded mounts as purely local navigation. */
export function usePublicationNavigation(publication: Publication, owner: Window | undefined, beforeNavigate: (id: NodeId) => void) {
  const prepare = useRef(beforeNavigate);
  prepare.current = beforeNavigate;
  const publicationId = publication.manifest?.id;
  const [state, setState] = useState<NavigationState>(() => {
    const initial = owner ? locationFrom(publication, new URL(owner.location.href))
      : {location: bindCanvas(publication, {id: publication.entry}, true), addressProblem: undefined};
    const browser = owner && publicationId ? readBrowserPosition(owner.history.state, publicationId) ?? {position: 0, last: 0} : undefined;
    return {entries: [initial.location], index: 0, addressProblem: initial.addressProblem, browser, visits: [initial.location]};
  });
  const attention = state.entries[state.index];
  const browserEnd = useRef(state.browser?.last ?? 0);
  const browserEnabled = state.browser !== undefined;
  useEffect(() => {
    if (!owner || !publicationId || !browserEnabled) return;
    const history = owner.history;
    /** Reuse the known part of the browser trail if a later history write is denied. */
    const onPopState = (event: PopStateEvent) => {
      const {location, addressProblem} = locationFrom(publication, new URL(owner.location.href));
      const marker = readBrowserPosition(event.state, publicationId);
      // A push after going back replaces newer entries, including stale bounds on older markers.
      const browser = marker ? {...marker, last: Math.max(marker.position, browserEnd.current)} : {position: 0, last: 0};
      browserEnd.current = browser.last;
      const recording = writeBrowserHistory(history, "replaceState", {kplexPublication: publicationId, ...browser});
      prepare.current(location.id);
      setState(previous => {
        const index = marker && previous.browser ? previous.index + marker.position - previous.browser.position : -1;
        const shared = {addressProblem, browser: recording ? browser : undefined, visits: visit(previous.visits, location)};
        if (index < 0 || index > previous.entries.length) return {...shared, entries: [location], index: 0};
        const entries = [...previous.entries];
        entries[index] = location;
        return {...shared, entries, index};
      });
    };
    const initial = readBrowserPosition(history.state, publicationId) ?? {position: 0, last: 0};
    if (!writeBrowserHistory(history, "replaceState", {kplexPublication: publicationId, ...initial})) {
      setState(previous => ({...previous, browser: undefined}));
      return;
    }
    owner.addEventListener("popstate", onPopState);
    return () => owner.removeEventListener("popstate", onPopState);
  }, [owner, publication, publicationId, browserEnabled]);

  /** Route canvas, addresses, search and safe document links through one history operation. */
  function activate(destination: PublicationLocation): boolean {
    const location = bindCanvas(publication, {...destination, canvas: {...attention.canvas, ...destination.canvas}});
    if (!publication.nodes.has(location.id) || !state.addressProblem && attention.id === location.id
      && attention.fragment === location.fragment && sameCanvasSettings(attention.canvas, location.canvas)) return false;
    prepare.current(location.id);
    let browser: BrowserPosition | undefined;
    if (owner && publicationId && state.browser) {
      const position = state.browser.position + 1;
      const next = {position, last: position};
      const url = publicationAddress(new URL(owner.location.href), location);
      if (writeBrowserHistory(owner.history, "pushState", {kplexPublication: publicationId, ...next}, url)) {
        browser = next;
        browserEnd.current = position;
      }
    }
    const index = state.index + 1;
    setState({entries: [...state.entries.slice(0, index), location], index, browser, visits: visit(state.visits, location)});
    return true;
  }

  /** Change only the current address. Setting changes do not add extra steps to note history. */
  function changeCanvas(settings: Partial<PublicationCanvasSettings>) {
    const location = bindCanvas(publication, {...attention, canvas: {...attention.canvas, ...settings}});
    if (sameCanvasSettings(attention.canvas, location.canvas)) return;
    let browser = state.browser;
    if (owner && publicationId && browser) {
      const url = publicationAddress(new URL(owner.location.href), location);
      if (!writeBrowserHistory(owner.history, "replaceState", {kplexPublication: publicationId, ...browser}, url)) browser = undefined;
    }
    const entries = [...state.entries];
    entries[state.index] = location;
    setState({...state, entries, browser});
  }

  const canGoBack = state.browser ? state.browser.position > 0 : state.index > 0;
  const canGoForward = state.browser ? state.browser.position < state.browser.last : state.index + 1 < state.entries.length;

  /** Do not move the host document's history from an embedded Compass. */
  function move(delta: -1 | 1) {
    if (!(delta === -1 ? canGoBack : canGoForward)) return;
    if (owner && state.browser) owner.history.go(delta);
    else {
      const index = state.index + delta;
      const location = state.entries[index];
      prepare.current(location.id);
      setState({...state, index, addressProblem: undefined, visits: visit(state.visits, location)});
    }
  }

  return {attention, activate, changeCanvas, move, visits: state.visits, addressProblem: state.addressProblem, canGoBack, canGoForward};
}
