import { noteTrackpadMove } from "../keyboard-navigation";
import { isVisible } from "../keyboard-navigation/geometry";
import { navigationSurfaces } from "../keyboard-navigation/surfaces";
import { isModalOverlayOpen } from "../modal-overlay";
import { screensaverActive } from "../screensaver/state";

type Point = { x: number; y: number };

export function remoteTarget({ x, y }: Point) {
  if (document.hidden || screensaverActive() || isModalOverlayOpen()) return null;
  const hit = document.elementFromPoint(x, y);
  if (
    !hit?.isConnected ||
    hit.closest(
      "[inert], [hidden], [data-layer-inactive], [data-page-leaving], [data-page-removed]",
    )
  )
    return null;
  // A transparent backdrop may let elementFromPoint see through a modal.
  const dialogs = navigationSurfaces("modal");
  for (let i = dialogs.length - 1; i >= 0; i--) {
    const dialog = dialogs[i];
    if (dialog.contains(hit)) break;
    if (!dialog.matches('[aria-modal="true"]') || !isVisible(dialog)) continue;
    // The scrim is the dialog's wrapper or its sibling. Menus can also be
    // separate portals above the modal. Never fall through to the page beneath.
    const wrapper = dialog.parentElement;
    if (wrapper?.matches("[data-back-layer], .fixed") && wrapper.contains(hit)) break;
    const menu = hit.closest(
      '[role="menu"], [data-harbor-context-layer], [data-back-layer][data-tv-focus-scope]',
    );
    if (menu && dialog.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING) break;
    return null;
  }
  return hit;
}

function boundary(
  el: Element,
  kind: "over" | "out" | "enter" | "leave",
  related: Element | null,
  point: Point,
) {
  // React derives enter/leave from bubbling over/out. Native listeners
  // (including the WebGL shelf) also need non-bubbling boundary events.
  const init = {
    bubbles: kind === "over" || kind === "out",
    relatedTarget: related,
    clientX: point.x,
    clientY: point.y,
    view: window,
  };
  el.dispatchEvent(new window.PointerEvent("pointer" + kind, { ...init, pointerType: "mouse" }));
  // A mouseout with no destination means leaving the window to the player.
  el.dispatchEvent(
    new MouseEvent("mouse" + kind, { ...init, relatedTarget: related ?? document.body }),
  );
}

/** Only the hit branch participates. Keep the old path even when React removes the hit node. */
export function trackRemoteHover(point: Point, onHide: () => void) {
  function hide(event?: Event) {
    if (event === motion) return;
    // The WebView can synthesize stationary mouse moves after layout/scroll.
    if (
      event instanceof MouseEvent &&
      (event.type === "mousemove" || event.type === "pointermove") &&
      event.movementX === 0 &&
      event.movementY === 0
    )
      return;
    onHide();
  }
  let motion: PointerEvent | null = null;
  let path: Element[] = [];
  let frame = 0;
  let moved = false;
  const observer = new window.MutationObserver(schedule);
  const watch = {
    childList: true,
    attributeFilter: [
      "inert",
      "hidden",
      "disabled",
      "aria-disabled",
      "data-layer-inactive",
      "data-page-leaving",
      "aria-modal",
    ],
  };

  function change(target: Element | null) {
    if (
      target === (path[0] ?? null) &&
      path.every((el, i) => el.parentElement === (path[i + 1] ?? document.body))
    )
      return;
    const next: Element[] = [];
    for (
      let el = target;
      el && el !== document.body && el !== document.documentElement;
      el = el.parentElement
    )
      next.push(el);
    let from = path.length;
    let to = next.length;
    while (from && to && path[from - 1] === next[to - 1]) {
      from--;
      to--;
    }
    const old = path;
    const previous = old.find((el) => el.isConnected) ?? null;
    path = next;
    // Observe only this branch and portal insertion points, never the whole app subtree.
    observer.disconnect();
    if (target) {
      observer.observe(document.body, watch);
      for (const el of next) observer.observe(el, watch);
    }
    for (let i = 0; i < from; i++) old[i].removeAttribute("data-remote-hover");
    for (let i = 0; i < to; i++) next[i].setAttribute("data-remote-hover", "");
    if (previous) boundary(previous, "out", target, point);
    for (let i = 0; i < from; i++) boundary(old[i], "leave", target, point);
    if (target) boundary(target, "over", previous, point);
    for (let i = to - 1; i >= 0; i--) boundary(next[i], "enter", previous, point);
  }

  function refresh() {
    frame = 0;
    const didMove = moved;
    moved = false;
    const hit = remoteTarget(point);
    let target = hit?.closest("[data-harbor-player]") ? null : hit;
    // A disabled action still lies inside its card. Keep the group's controls visible.
    const disabled = target?.closest(":disabled, [aria-disabled=true]");
    if (disabled) target = disabled.parentElement;
    if (target === document.body || target === document.documentElement) target = null;
    if (didMove && target) noteTrackpadMove();
    change(target);
    // Only coordinate-driven previews need movement. Broadcasting mousemove
    // would wake playback, feed shared cursors and drive unrelated drag handlers.
    if (
      didMove &&
      target?.closest("[data-preview-anchor], [data-preview-panel], [data-scene-home]")
    ) {
      motion = new window.PointerEvent("pointermove", {
        bubbles: true,
        pointerType: "mouse",
        clientX: point.x,
        clientY: point.y,
      });
      target.dispatchEvent(motion);
      motion = null;
    }
  }

  function schedule() {
    if (!frame) frame = window.requestAnimationFrame(refresh);
  }

  function scroll(event?: Event) {
    // A WebGL shelf has a single DOM hit for many tiles. Release the old
    // tile and cancel its pending frame even when the DOM hit stays the same.
    const scene = path.find((el) => el.hasAttribute("data-scene-home"));
    if (
      scene &&
      (!event ||
        event.target === document ||
        (event.target instanceof Element && event.target.contains(scene)))
    ) {
      scene.dispatchEvent(new Event("harbor:scene-scroll"));
      moved = false;
    }
    schedule();
  }

  function modality() {
    if (document.documentElement.dataset.inputModality === "keys") hide();
  }
  const inputs = ["pointermove", "mousemove", "pointerdown", "wheel", "keydown"] as const;
  for (const event of inputs) window.addEventListener(event, hide, true);
  window.addEventListener("blur", hide);
  window.addEventListener("harbor:input-modality", modality);
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("scroll", scroll, true);
  return {
    move() {
      moved = true;
      schedule();
    },
    flush() {
      if (!frame) return;
      window.cancelAnimationFrame(frame);
      refresh();
    },
    scroll,
    schedule,
    dispose() {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scroll, true);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("harbor:input-modality", modality);
      window.removeEventListener("blur", hide);
      for (const event of inputs) window.removeEventListener(event, hide, true);
      change(null);
    },
  };
}
