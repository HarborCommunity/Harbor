import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import type { RemotePointerCommand } from "@/lib/remote/protocol";

const TAP_SLOP_PX = 4;

const AXIS_SLOP_PX = 8;
const BACK_DISTANCE_PX = 64;

type Contact = { startX: number; startY: number; x: number; y: number };
type Mode = "tap" | "move" | "pending" | "horizontal" | "scroll" | "blocked";
export function TouchpadSurface({
  onPointerCommand,
  className,
  children,
  onBack,
}: {
  onPointerCommand: (command: RemotePointerCommand) => void;
  className?: string;
  children?: ReactNode;
  onBack?: () => void;
}) {
  const t = useT();
  const contacts = useRef(new Map<number, Contact>()).current;
  const mode = useRef<Mode>("tap");
  const lastScroll = useRef(0);

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || contacts.has(e.pointerId)) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Some WebViews only support implicit touch capture.
    }
    const { clientX: x, clientY: y } = e;
    contacts.set(e.pointerId, { startX: x, startY: y, x, y });
    if (contacts.size === 1) mode.current = "tap";
    else if (contacts.size === 2 && onBack && mode.current !== "blocked") {
      mode.current = "pending";
      lastScroll.current = 0;
      for (const point of contacts.values()) {
        point.startX = point.x;
        point.startY = point.y;
      }
    } else mode.current = "blocked";
  };

  const track = (e: ReactPointerEvent, release = false) => {
    const point = contacts.get(e.pointerId);
    if (!point || mode.current === "blocked") return;
    const dx = e.clientX - point.x;
    const dy = e.clientY - point.y;
    if (contacts.size === 1) {
      if (mode.current === "tap" && Math.max(Math.abs(dx), Math.abs(dy)) <= TAP_SLOP_PX) return;
      if (!dx && !dy) return;
      mode.current = "move";
      point.x = e.clientX;
      point.y = e.clientY;
      onPointerCommand({ action: "pointer", phase: "move", dx, dy });
      return;
    }
    if (!onBack) {
      mode.current = "blocked";
      return;
    }
    point.x = e.clientX;
    point.y = e.clientY;
    const [a, b] = contacts.values();
    const ax = a.x - a.startX,
      bx = b.x - b.startX;
    const ay = a.y - a.startY,
      by = b.y - b.startY;
    const y = (ay + by) / 2;
    // Both fingers must agree before locking an axis. A pinch is not navigation.
    if (mode.current === "pending") {
      if (
        ay * by > 0 &&
        Math.min(Math.abs(ay), Math.abs(by)) >= AXIS_SLOP_PX &&
        Math.abs(ay) > Math.abs(ax) &&
        Math.abs(by) > Math.abs(bx)
      )
        mode.current = "scroll";
      else if (
        ax * bx > 0 &&
        Math.min(Math.abs(ax), Math.abs(bx)) >= AXIS_SLOP_PX &&
        Math.abs(ax) > Math.abs(ay) &&
        Math.abs(bx) > Math.abs(by)
      )
        mode.current = "horizontal";
    }
    if (mode.current === "scroll" && y !== lastScroll.current) {
      onPointerCommand({ action: "pointer", phase: "scroll", dy: lastScroll.current - y });
      lastScroll.current = y;
    } else if (
      release &&
      mode.current === "horizontal" &&
      Math.min(ax, bx) >= BACK_DISTANCE_PX &&
      ax > 2 * Math.abs(ay) &&
      bx > 2 * Math.abs(by)
    )
      onBack();
  };

  const cancelPointer = (e: ReactPointerEvent) => {
    // Ignore the remaining fingers until the entire gesture has ended.
    if (contacts.delete(e.pointerId)) mode.current = "blocked";
  };

  const endPointer = (e: ReactPointerEvent) => {
    if (!contacts.has(e.pointerId)) return;
    track(e, true);
    if (mode.current === "tap") onPointerCommand({ action: "pointer", phase: "tap" });
    cancelPointer(e);
  };

  const hint = onBack ? t("remote.touchpadGestures") : "";
  return (
    <div
      role="application"
      aria-label={[t("Touchpad. Swipe to move, tap to select."), hint].join(" ").trim()}
      className={`relative touch-none select-none overflow-hidden ${className ?? ""}`}
      style={{
        touchAction: "none",
        WebkitTouchCallout: "none",
        WebkitUserSelect: "none",
        userSelect: "none",
      }}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => track(e)}
      onPointerUp={endPointer}
      onPointerCancel={cancelPointer}
      onLostPointerCapture={cancelPointer}
      onPointerLeave={cancelPointer}
    >
      {hint && (
        <p
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-ink-muted"
        >
          {hint}
        </p>
      )}
      {children}
    </div>
  );
}
