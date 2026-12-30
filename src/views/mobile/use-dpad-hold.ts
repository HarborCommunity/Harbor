import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

export const DPAD_HOLD_INITIAL_DELAY_MS = 380;
export const DPAD_HOLD_START_INTERVAL_MS = 340;
export const DPAD_HOLD_MIN_INTERVAL_MS = 110;
export const DPAD_HOLD_ACCEL_STEP_MS = 42;
export const DPAD_RELEASE_VISUAL_MS = 120;
const SUPPRESS_CLICK_TTL_MS = 400;

type ActivePress<T extends string> = {
  dir: T;
  pointerId: number;
  target: HTMLElement | null;
  captured: boolean;
};

export type DpadHoldBinding = {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void;
  onClick: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onContextMenu: (event: { preventDefault: () => void }) => void;
  onDragStart: (event: { preventDefault: () => void }) => void;
};

/**
 * Press-and-hold repeat for directional D-pad controls.
 *
 * Fires one command immediately on primary pointer press and repeats after an
 * initial hold delay, accelerating down to a floor. Suppresses the trailing
 * synthetic click from that pointer sequence while preserving standalone
 * keyboard/assistive click activation.
 */
export function useDpadHold<T extends string>({
  onCommand,
  enabled = true,
}: {
  onCommand: (dir: T, repeat?: boolean) => void;
  enabled?: boolean;
}) {
  const onCommandRef = useRef(onCommand);
  onCommandRef.current = onCommand;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const [pressed, setPressed] = useState<T | null>(null);
  const [holding, setHolding] = useState(false);

  const activeRef = useRef<ActivePress<T> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdDelayRef = useRef(DPAD_HOLD_START_INTERVAL_MS);
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickDirRef = useRef<T | null>(null);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current != null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current != null) {
      clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
  }, []);

  const clearSuppressClick = useCallback(() => {
    suppressClickDirRef.current = null;
    if (suppressTimerRef.current != null) {
      clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
  }, []);

  const armSuppressClick = useCallback(
    (dir: T) => {
      clearSuppressClick();
      suppressClickDirRef.current = dir;
      suppressTimerRef.current = setTimeout(() => {
        suppressClickDirRef.current = null;
        suppressTimerRef.current = null;
      }, SUPPRESS_CLICK_TTL_MS);
    },
    [clearSuppressClick],
  );

  const releaseCapture = useCallback((active: ActivePress<T>) => {
    if (!active.target) return;
    try {
      if (active.target.hasPointerCapture?.(active.pointerId)) {
        active.target.releasePointerCapture?.(active.pointerId);
      }
    } catch {
      // Ignore synthetic/unmounted capture release failures.
    }
  }, []);

  const stopActive = useCallback(
    (suppressClick: boolean, immediateVisual: boolean) => {
      const active = activeRef.current;
      if (!active) return;
      activeRef.current = null;
      clearHoldTimer();
      releaseCapture(active);

      if (suppressClick) armSuppressClick(active.dir);
      else clearSuppressClick();

      clearReleaseTimer();
      if (immediateVisual) {
        setPressed(null);
        setHolding(false);
      } else {
        releaseTimerRef.current = setTimeout(() => {
          releaseTimerRef.current = null;
          setPressed(null);
          setHolding(false);
        }, DPAD_RELEASE_VISUAL_MS);
      }
    },
    [armSuppressClick, clearHoldTimer, clearReleaseTimer, clearSuppressClick, releaseCapture],
  );

  const stopAll = useCallback(() => {
    const active = activeRef.current;
    activeRef.current = null;
    clearHoldTimer();
    clearReleaseTimer();
    clearSuppressClick();
    if (active) releaseCapture(active);
    setPressed(null);
    setHolding(false);
  }, [clearHoldTimer, clearReleaseTimer, clearSuppressClick, releaseCapture]);

  const tick = useCallback(() => {
    holdTimerRef.current = null;
    const active = activeRef.current;
    if (!active || !enabledRef.current) return;
    setHolding(true);
    onCommandRef.current(active.dir, true);
    holdDelayRef.current = Math.max(
      DPAD_HOLD_MIN_INTERVAL_MS,
      holdDelayRef.current - DPAD_HOLD_ACCEL_STEP_MS,
    );
    holdTimerRef.current = setTimeout(tick, holdDelayRef.current);
  }, []);

  const startPress = useCallback(
    (dir: T, event: ReactPointerEvent<HTMLElement>) => {
      if (!enabledRef.current) return;
      if (event.isPrimary === false) return;
      if (typeof event.button === "number" && event.button !== 0) return;

      if (activeRef.current) {
        clearHoldTimer();
        releaseCapture(activeRef.current);
        activeRef.current = null;
      }

      clearReleaseTimer();
      clearSuppressClick();

      let captured = false;
      if (typeof event.currentTarget.setPointerCapture === "function") {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
          captured = true;
        } catch {
          // Some WebViews only support implicit touch capture.
        }
      }

      activeRef.current = {
        dir,
        pointerId: event.pointerId,
        target: event.currentTarget,
        captured,
      };
      setPressed(dir);
      setHolding(false);
      onCommandRef.current(dir, false);
      holdDelayRef.current = DPAD_HOLD_START_INTERVAL_MS;
      holdTimerRef.current = setTimeout(tick, DPAD_HOLD_INITIAL_DELAY_MS);
    },
    [clearHoldTimer, clearReleaseTimer, clearSuppressClick, releaseCapture, tick],
  );

  useEffect(() => {
    if (!enabled) stopAll();
  }, [enabled, stopAll]);

  useEffect(() => {
    const onWindowPointerUp = (event: PointerEvent) => {
      if (activeRef.current?.pointerId === event.pointerId) stopActive(true, false);
    };
    const onWindowPointerCancel = (event: PointerEvent) => {
      if (activeRef.current?.pointerId === event.pointerId) stopActive(false, true);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") stopAll();
    };

    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerCancel);
    window.addEventListener("blur", stopAll);
    window.addEventListener("pagehide", stopAll);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerCancel);
      window.removeEventListener("blur", stopAll);
      window.removeEventListener("pagehide", stopAll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [stopActive, stopAll]);

  useEffect(
    () => () => {
      const active = activeRef.current;
      activeRef.current = null;
      clearHoldTimer();
      clearReleaseTimer();
      clearSuppressClick();
      if (active) releaseCapture(active);
    },
    [clearHoldTimer, clearReleaseTimer, clearSuppressClick, releaseCapture],
  );

  const bind = useCallback(
    (dir: T): DpadHoldBinding => ({
      onPointerDown: (event) => startPress(dir, event),
      onPointerUp: (event) => {
        if (activeRef.current?.pointerId === event.pointerId) stopActive(true, false);
      },
      onPointerLeave: (event) => {
        const active = activeRef.current;
        if (active && active.pointerId === event.pointerId && !active.captured) {
          stopActive(false, false);
        }
      },
      onPointerCancel: (event) => {
        if (activeRef.current?.pointerId === event.pointerId) stopActive(false, true);
      },
      onLostPointerCapture: (event) => {
        if (activeRef.current?.pointerId === event.pointerId) stopActive(false, true);
      },
      onClick: () => {
        if (!enabledRef.current) return;
        if (activeRef.current?.dir === dir) return;
        if (suppressClickDirRef.current === dir) {
          clearSuppressClick();
          return;
        }
        onCommandRef.current(dir, false);
      },
      onKeyDown: (event) => {
        if (event.key === "Enter" || event.key === " ") clearSuppressClick();
      },
      onContextMenu: (event) => {
        event.preventDefault();
      },
      onDragStart: (event) => {
        event.preventDefault();
      },
    }),
    [clearSuppressClick, startPress, stopActive],
  );

  return { pressed, holding, bind, stop: stopAll };
}
