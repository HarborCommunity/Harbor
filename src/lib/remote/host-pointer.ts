import { nearestScrollable } from "../nearest-scrollable";
import { remoteTarget, trackRemoteHover } from "./host-hover";
import type { RemotePointerCommand } from "./protocol";
import { armFocusedTextEntry } from "./text-entry";

const POINTER_GAIN = 2;
let pointer: { owner: number; element: HTMLDivElement; x: number; y: number } | null = null;
let hover: ReturnType<typeof trackRemoteHover> | null = null;

function positionPointer(dx = 0, dy = 0) {
  if (!pointer) return;
  pointer.x = Math.max(0, Math.min(window.innerWidth - 1, pointer.x + dx * POINTER_GAIN));
  pointer.y = Math.max(0, Math.min(window.innerHeight - 1, pointer.y + dy * POINTER_GAIN));
  pointer.element.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0) translate(-50%, -50%)`;
}

function resizePointer() {
  positionPointer();
  hover?.schedule();
}

function clearHover() {
  const active = hover;
  hover = null;
  active?.dispose();
}

export function hideRemotePointer(clientId?: number) {
  if (!pointer || (clientId !== undefined && pointer.owner !== clientId)) return;
  window.removeEventListener("resize", resizePointer);
  pointer.element.remove();
  pointer = null;
  clearHover();
}

function announcePointerActivity() {
  return window.dispatchEvent(new Event("harbor:user-activity", { cancelable: true }));
}

export function handleRemotePointer(command: RemotePointerCommand, clientId: number) {
  if (command.phase === "scroll") {
    if (!pointer || pointer.owner !== clientId || !Number.isFinite(command.dy)) return;
    if (!announcePointerActivity()) return clearHover();
    const target = remoteTarget(pointer);
    if (!target || target.closest("[data-harbor-player]")) return clearHover();
    // Wheel events also control playback. Scroll only the container under the cursor.
    const box = nearestScrollable(target);
    if (box) {
      box.scrollTop += command.dy * POINTER_GAIN;
      hover ??= trackRemoteHover(pointer, hideRemotePointer);
      hover.scroll();
    }
    return;
  }
  if (command.phase === "hide") return hideRemotePointer(clientId);
  if (command.phase === "move" && (!Number.isFinite(command.dx) || !Number.isFinite(command.dy)))
    return;
  if (command.phase !== "show" && command.phase !== "move" && command.phase !== "tap") return;
  if (!pointer) {
    const element = document.createElement("div");
    element.dataset.remotePointer = "";
    element.setAttribute("aria-hidden", "true");
    element.style.cssText = `
      position: fixed; top: 0; left: 0; z-index: 2147483647; pointer-events: none;
      width: 20px; height: 20px; border: 3px solid white; border-radius: 50%;
      background: rgba(20, 20, 25, .45); box-shadow: 0 0 0 1px #0009, 0 2px 6px #0009;
    `;
    document.body.append(element);
    pointer = { owner: clientId, element, x: window.innerWidth / 2, y: window.innerHeight / 2 };
    window.addEventListener("resize", resizePointer);
  }
  if (pointer.owner !== clientId) clearHover();
  pointer.owner = clientId;
  if (command.phase === "show") return positionPointer();
  if (!announcePointerActivity()) return clearHover();
  const hidden =
    document.documentElement.hasAttribute("data-player-chrome-mounted") &&
    !document.documentElement.hasAttribute("data-player-chrome-visible");
  window.dispatchEvent(new Event("harbor:controller-activity"));
  if (command.phase === "move") {
    positionPointer(command.dx, command.dy);
    hover ??= trackRemoteHover(pointer, hideRemotePointer);
    return hover.move();
  }

  // A tap can arrive in the same frame as the move that reveals its button.
  hover?.flush();
  const { x, y } = pointer;
  const target = remoteTarget(pointer);
  if (
    hidden &&
    target?.closest("[data-harbor-player]") &&
    !target.closest("[data-player-autosync], [role=dialog]")
  )
    return;
  for (let el = target; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.opacity === "0" || style.visibility === "hidden") return;
  }
  if (
    !target ||
    target.closest("[inert], [hidden], [data-layer-inactive], :disabled, [aria-disabled=true]")
  )
    return;
  const field = target.closest("input, textarea");
  if (field instanceof HTMLElement) field.focus({ preventScroll: true });
  target.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      detail: 1,
    }),
  );
  if (field && field === document.activeElement) armFocusedTextEntry();
}
