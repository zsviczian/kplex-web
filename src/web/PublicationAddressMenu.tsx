/** Copy a short or full public note address with the reader's owning document and clipboard. */
import {useEffect, useRef, useState, type KeyboardEvent} from "react";
import {compassControls} from "../lang/webPublication";
import {FloatingLayer} from "../ui/components/FloatingLayer";

const positioning = {preferredWidth: 250, minimumWidth: 160, viewportMargin: 8, anchorGap: 5, minimumMaxHeight: 55};

/** Reuse the shared floating geometry and keep fallback selection available if clipboard access is denied. */
export function PublicationAddressMenu({anchor, address, shortAddress, onDismiss, onCopied, onExplore}: {
  anchor: HTMLElement; address: string; shortAddress?: string; onDismiss: (restoreFocus: boolean) => void; onCopied: () => void; onExplore?: () => void;
}) {
  const anchorRef = useRef<HTMLElement | null>(anchor);
  const panel = useRef<HTMLDivElement>(null);
  const active = useRef(true);
  const [manual, setManual] = useState<string>();
  anchorRef.current = anchor;
  useEffect(() => {
    active.current = true;
    return () => {active.current = false;};
  }, []);

  /** Request the browser's clipboard in the original menu gesture. */
  async function copy(value: string) {
    try {
      const clipboard = anchor.ownerDocument.defaultView?.navigator.clipboard;
      if (!clipboard) throw new Error("Clipboard unavailable");
      await clipboard.writeText(value);
      if (active.current) {onCopied();onDismiss(true);}
    } catch {if (active.current) setManual(value);}
  }

  /** Offer arrow navigation between the available copy choices without moving canvas focus. */
  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (manual || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]:enabled"));
    const index = buttons.findIndex(button => button === event.target);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    const target = buttons[next];
    event.preventDefault();
    target?.focus();
  }

  return <FloatingLayer open anchorRef={anchorRef} panelRef={panel} insideRoots={() => [panel.current]}
    dismissWhenAnchorHidden onDismiss={reason => onDismiss(reason === "escape")} portalTarget={() => anchor.closest(".kplex-publication")}
    positioning={positioning}>
    {style => <div ref={panel} style={style} className="kplex-publication-address-menu" role={manual ? "dialog" : "menu"}
      aria-label={compassControls.copyAddress} onKeyDown={onKey}>
      {manual ? <input autoFocus readOnly aria-label={compassControls.address} value={manual} onFocus={event => event.currentTarget.select()} />
        : <>
          <button type="button" role="menuitem" autoFocus={Boolean(shortAddress)} disabled={!shortAddress}
            onClick={() => {if (shortAddress) void copy(shortAddress);}}>{compassControls.copyShortAddress}</button>
          <button type="button" role="menuitem" autoFocus={!shortAddress} onClick={() => {void copy(address);}}>{compassControls.copyFullAddress}</button>
          {onExplore && <button type="button" role="menuitem" onClick={() => {onDismiss(false); onExplore();}}>{compassControls.startExploration}</button>}
          {!shortAddress && <p>{compassControls.ambiguousAddress}</p>}
        </>}
    </div>}
  </FloatingLayer>;
}
