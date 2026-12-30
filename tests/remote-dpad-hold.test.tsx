import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import * as React from "react";
import { renderElement, act } from "./helpers/picker-dom.tsx";
import { ProfilesProvider } from "../src/lib/profiles.tsx";
import {
  DPAD_HOLD_INITIAL_DELAY_MS,
  DPAD_HOLD_START_INTERVAL_MS,
  DPAD_HOLD_ACCEL_STEP_MS,
} from "../src/views/mobile/use-dpad-hold.ts";
import { TouchpadSurface } from "../src/views/mobile/touchpad-surface.tsx";
import { idleSnapshot, type RemoteCommand } from "../src/lib/remote/protocol.ts";

const hook = registerHooks({
  load(url, context, next) {
    if (url.endsWith("/components/harbor-loader.tsx"))
      return { format: "module", shortCircuit: true, source: "export const HarborLoader=()=>null" };
    if (url.endsWith("/player/cast-icon.tsx"))
      return { format: "module", shortCircuit: true, source: "export const CastIcon=()=>null" };
    const stubs: Record<string, string> = {
      "mobile-remote":
        "export const commands=[]; export const MobileRemoteProvider=({children})=>children; export const useMobileRemote=()=>({connected:true,snapshot:{playing:true,idle:false,positionSec:40,volume:0.5,muted:false,target:{label:'test'}},sendCommand:cmd=>commands.push(cmd)})",
      "mobile-browse":
        "import * as React from 'react'; export const MobileBrowse=()=>React.createElement('div',{'data-testid':'home-browse'},React.createElement('img',{src:'https://image.tmdb.org/t/p/w1280/backdrop.jpg',alt:''}))",
      "mobile-search": "export const MobileSearch=()=>null",
      "mobile-profile": "export const MobileProfile=()=>null",
      "mobile-library": "export const MobileLibrary=()=>null",
      "mobile-services": "export const MobileServices=()=>null",
      "renderer-sheet": "export const RendererSheet=()=>null",
      "remote-extras":
        "export const KeyboardOverlay=()=>null, SpeedSleepSheet=()=>null, SHEET_EXIT_CSS=''",
      "voice-search": "export const VoiceSearch=()=>null, getSpeechRecognition=()=>null",
    };
    for (const [name, source] of Object.entries(stubs)) {
      if (url.endsWith("/mobile/" + name + ".tsx"))
        return { format: "module", shortCircuit: true, source };
    }
    return next(url, context);
  },
});

const { DpadRemote } = await import("../src/views/mobile/dpad-remote.tsx");
const { MobileShell } = await import("../src/views/mobile/mobile-shell.tsx");
const { RemoteSurface } = await import("../src/views/remote-app.tsx");
const { commands } = (await import("../src/views/mobile/mobile-remote.tsx")) as unknown as {
  commands: RemoteCommand[];
};
hook.deregister();

const DIR_CLIPS = {
  up: "50% 47%",
  right: "53% 50%",
  down: "50% 53%",
  left: "47% 50%",
} as const;

type Dir = keyof typeof DIR_CLIPS;

function dpadButton(dir: Dir): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>(`button[style*="${DIR_CLIPS[dir]}"]`);
  assert.ok(el, `expected D-pad button for ${dir}`);
  return el;
}

function okButton(): HTMLButtonElement {
  const dpad = document.querySelector("[data-remote-dpad]");
  assert.ok(dpad);
  const buttons = [...dpad.querySelectorAll<HTMLButtonElement>("button")];
  const ok = buttons.find((b) => !b.style.clipPath);
  assert.ok(ok, "expected OK button inside D-pad");
  return ok;
}

function dispatchPointer(
  target: EventTarget,
  type: string,
  opts: {
    pointerId?: number;
    button?: number;
    isPrimary?: boolean;
    pointerType?: string;
    clientX?: number;
    clientY?: number;
  } = {},
) {
  const event = new window.MouseEvent(type, {
    bubbles: type !== "pointerleave",
    cancelable: true,
    button: opts.button ?? 0,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: opts.pointerId ?? 1 },
    isPrimary: { value: opts.isPrimary ?? true },
    pointerType: { value: opts.pointerType ?? "touch" },
  });
  return act(() => {
    target.dispatchEvent(event);
  });
}

function withPointerCapture(el: HTMLElement) {
  const captured = new Set<number>();
  const events: string[] = [];
  el.setPointerCapture = (id: number) => {
    captured.add(id);
    events.push(`capture:${id}`);
  };
  el.hasPointerCapture = (id: number) => captured.has(id);
  el.releasePointerCapture = (id: number) => {
    captured.delete(id);
    events.push(`release:${id}`);
  };
  return { captured, events };
}

test("short tap on each D-pad direction sends one command with no extra trailing click", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  commands.length = 0;
  const ui = await renderElement(<DpadRemote />);
  try {
    for (const dir of ["up", "right", "down", "left"] as const) {
      commands.length = 0;
      const btn = dpadButton(dir);
      const cap = withPointerCapture(btn);

      await dispatchPointer(btn, "pointerdown");
      assert.deepEqual(commands, [{ action: "nav", key: dir }]);
      assert.deepEqual(cap.events, ["capture:1"]);

      await act(() => t.mock.timers.tick(80));
      await dispatchPointer(btn, "pointerup");
      // Standard browser order: lostpointercapture fires right after pointerup, then click.
      await dispatchPointer(btn, "lostpointercapture");
      await act(() => btn.click());

      assert.deepEqual(commands, [{ action: "nav", key: dir }]);
      assert.deepEqual(cap.events, ["capture:1", "release:1"]);

      await act(() => t.mock.timers.tick(1000));
      assert.deepEqual(commands, [{ action: "nav", key: dir }]);
    }
  } finally {
    await ui.unmount();
  }
});

test("holding a D-pad direction repeats after delay and stops cleanly on release without extra click", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  commands.length = 0;
  const ui = await renderElement(<DpadRemote />);
  try {
    for (const dir of ["up", "right", "down", "left"] as const) {
      commands.length = 0;
      const btn = dpadButton(dir);
      withPointerCapture(btn);

      await dispatchPointer(btn, "pointerdown");
      assert.equal(commands.length, 1);

      await act(() => t.mock.timers.tick(DPAD_HOLD_INITIAL_DELAY_MS - 1));
      assert.equal(commands.length, 1, `${dir} must wait for initial delay before repeating`);

      await act(() => t.mock.timers.tick(1));
      assert.equal(commands.length, 2, `${dir} should repeat at initial delay`);

      const secondInterval = DPAD_HOLD_START_INTERVAL_MS - DPAD_HOLD_ACCEL_STEP_MS;
      await act(() => t.mock.timers.tick(secondInterval));
      assert.equal(commands.length, 3, `${dir} should accelerate repeats`);

      await dispatchPointer(btn, "pointerup");
      await dispatchPointer(btn, "lostpointercapture");
      await act(() => btn.click());
      assert.equal(commands.length, 3, `${dir} must not fire an extra click on release`);

      await act(() => t.mock.timers.tick(1000));
      assert.equal(commands.length, 3, `${dir} must stop repeating after release`);
      assert.ok(commands.every((c) => c.action === "nav" && c.key === dir));
    }
  } finally {
    await ui.unmount();
  }
});

test("hold repeat stops on pointercancel, lostpointercapture, blur, visibilitychange, pagehide and inactive prop", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let setActive: ((v: boolean) => void) | null = null;
  function Harness() {
    const [active, set] = React.useState(true);
    setActive = set;
    return <DpadRemote active={active} />;
  }
  const ui = await renderElement(<Harness />);
  const origVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
  const setVisibility = (state: DocumentVisibilityState) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
  };

  try {
    const scenarios: Array<{
      name: string;
      interrupt: (btn: HTMLButtonElement) => Promise<void>;
    }> = [
      {
        name: "pointercancel",
        interrupt: (btn) => dispatchPointer(btn, "pointercancel"),
      },
      {
        name: "lostpointercapture",
        interrupt: (btn) => dispatchPointer(btn, "lostpointercapture"),
      },
      {
        name: "window blur",
        interrupt: () => act(() => window.dispatchEvent(new window.Event("blur"))),
      },
      {
        name: "visibilitychange hidden",
        interrupt: async () => {
          setVisibility("hidden");
          await act(() => document.dispatchEvent(new window.Event("visibilitychange")));
          setVisibility("visible");
        },
      },
      {
        name: "pagehide",
        interrupt: () => act(() => window.dispatchEvent(new window.Event("pagehide"))),
      },
      {
        name: "active=false",
        interrupt: async () => {
          await act(() => setActive?.(false));
          await act(() => setActive?.(true));
        },
      },
    ];

    for (const scenario of scenarios) {
      commands.length = 0;
      const btn = dpadButton("down");
      withPointerCapture(btn);

      await dispatchPointer(btn, "pointerdown");
      await act(() => t.mock.timers.tick(DPAD_HOLD_INITIAL_DELAY_MS));
      assert.equal(commands.length, 2, `${scenario.name}: repeat should have started`);

      await scenario.interrupt(btn);
      await act(() => t.mock.timers.tick(1500));
      assert.equal(commands.length, 2, `${scenario.name}: repeat must stop immediately`);
    }

    // Fallback without pointer capture: leaving the button or releasing on window stops repeat.
    commands.length = 0;
    const up = dpadButton("up");
    up.setPointerCapture = () => {
      throw new Error("no capture");
    };
    await dispatchPointer(up, "pointerdown");
    await act(() => t.mock.timers.tick(DPAD_HOLD_INITIAL_DELAY_MS));
    assert.equal(commands.length, 2);
    // React maps pointerout (bubbling) to onPointerLeave.
    await dispatchPointer(up, "pointerout");
    await act(() => t.mock.timers.tick(1000));
    assert.equal(commands.length, 2);

    commands.length = 0;
    await dispatchPointer(up, "pointerdown");
    await act(() => t.mock.timers.tick(DPAD_HOLD_INITIAL_DELAY_MS));
    assert.equal(commands.length, 2);
    await dispatchPointer(window, "pointerup");
    await act(() => t.mock.timers.tick(1000));
    assert.equal(commands.length, 2);
  } finally {
    if (origVisibility) Object.defineProperty(document, "visibilityState", origVisibility);
    else delete (document as unknown as Record<string, unknown>).visibilityState;
    await ui.unmount();
  }
});

test("D-pad suppresses contextmenu, dragstart, selection and touch callout locally without blocking hold or non-remote elements", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  commands.length = 0;
  const outside = document.createElement("div");
  document.body.append(outside);
  const ui = await renderElement(<DpadRemote />);
  try {
    const surface = document.querySelector<HTMLElement>(".harbor-remote-surface");
    const dpad = document.querySelector<HTMLElement>("[data-remote-dpad]");
    assert.ok(surface && dpad);
    assert.equal(dpad.style.touchAction, "none");

    const up = dpadButton("up");
    assert.equal(up.style.touchAction, "none");
    assert.equal(up.style.userSelect, "none");

    // All icons/logos inside the remote surface are non-draggable.
    const imgs = [...surface.querySelectorAll("img")];
    assert.ok(imgs.length > 0);
    for (const img of imgs) assert.equal(img.draggable, false);

    // Secondary/non-primary pointer events are ignored.
    await dispatchPointer(up, "pointerdown", { button: 2, pointerType: "mouse" });
    await dispatchPointer(up, "pointerdown", { isPrimary: false, pointerId: 2 });
    assert.deepEqual(commands, []);

    // Context menu and dragstart are prevented on the control and do not interrupt a hold.
    withPointerCapture(up);
    await dispatchPointer(up, "pointerdown");
    const ctx = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(() => up.dispatchEvent(ctx));
    assert.equal(ctx.defaultPrevented, true);

    const drag = new window.Event("dragstart", { bubbles: true, cancelable: true });
    await act(() => up.dispatchEvent(drag));
    assert.equal(drag.defaultPrevented, true);

    await act(() => t.mock.timers.tick(DPAD_HOLD_INITIAL_DELAY_MS));
    assert.equal(commands.length, 2, "prevented contextmenu must not interrupt hold repeat");
    await dispatchPointer(up, "pointerup");

    // Outside the remote control, contextmenu is not inhibited.
    const outsideCtx = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    outside.dispatchEvent(outsideCtx);
    assert.equal(outsideCtx.defaultPrevented, false);
  } finally {
    outside.remove();
    await ui.unmount();
  }
});

test("OK and toggle buttons never repeat when held and keyboard activation stays intact", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  commands.length = 0;
  const ui = await renderElement(<DpadRemote />);
  try {
    const ok = okButton();
    const pause = document.querySelector('[style*="/remote-icons/pause.png"]')?.closest("button");
    assert.ok(pause);

    // Hold OK for >1s: no repeat on pointerdown, single select on click.
    await dispatchPointer(ok, "pointerdown");
    await act(() => t.mock.timers.tick(1200));
    assert.deepEqual(commands, []);
    await dispatchPointer(ok, "pointerup");
    await act(() => ok.click());
    assert.deepEqual(commands, [{ action: "nav", key: "select" }]);

    // Hold Pause toggle for >1s: single pause on click, never repeats.
    commands.length = 0;
    await dispatchPointer(pause, "pointerdown");
    await act(() => t.mock.timers.tick(1200));
    assert.deepEqual(commands, []);
    await dispatchPointer(pause, "pointerup");
    await act(() => pause.click());
    assert.deepEqual(commands, [{ action: "pause" }]);

    // Keyboard activation on D-pad works even right after a pointer release with no trailing click.
    commands.length = 0;
    const right = dpadButton("right");
    assert.ok(right.getAttribute("aria-label"));
    assert.equal(right.type, "button");

    await dispatchPointer(right, "pointerdown");
    await dispatchPointer(right, "pointerup");
    // User immediately activates via keyboard Enter (no pointer click arrived).
    await act(() =>
      right.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      ),
    );
    await act(() => right.click());
    assert.deepEqual(commands, [
      { action: "nav", key: "right" },
      { action: "nav", key: "right" },
    ]);
  } finally {
    await ui.unmount();
  }
});

test("MobileShell hides the inactive Home TMDB layer with visibility:hidden and inert when Remote is active", async () => {
  const ui = await renderElement(
    <ProfilesProvider>
      <MobileShell />
    </ProfilesProvider>,
  );
  try {
    const homeBrowse = document.querySelector<HTMLElement>('[data-testid="home-browse"]');
    assert.ok(homeBrowse);
    const homeLayer = homeBrowse.closest<HTMLElement>(".harbor-tab-layer");
    assert.ok(homeLayer);
    const homeImg = homeBrowse.querySelector("img");
    assert.ok(homeImg);

    // Home tab active initially: visible, interactive, contextmenu allowed.
    assert.equal(homeLayer.hasAttribute("inert"), false);
    assert.equal(window.getComputedStyle(homeLayer).visibility, "visible");
    const homeCtx = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    homeImg.dispatchEvent(homeCtx);
    assert.equal(homeCtx.defaultPrevented, false);

    // Switch to the Remote tab (first button in BottomTabBar).
    const navButtons = document.querySelectorAll<HTMLButtonElement>("nav button");
    assert.ok(navButtons.length >= 3);
    await act(() => navButtons[0].click());

    assert.equal(homeLayer.hasAttribute("inert"), true);
    assert.equal(homeLayer.getAttribute("aria-hidden"), "true");
    assert.equal(window.getComputedStyle(homeLayer).visibility, "hidden");

    // Remote D-pad is active and visible.
    const dpad = document.querySelector<HTMLElement>("[data-remote-dpad]");
    assert.ok(dpad);
    const remoteLayer = dpad.closest<HTMLElement>(".harbor-tab-layer");
    assert.ok(remoteLayer);
    assert.equal(remoteLayer.hasAttribute("inert"), false);
    assert.equal(window.getComputedStyle(remoteLayer).visibility, "visible");
  } finally {
    await ui.unmount();
  }
});

test("TouchpadSurface and now-playing poster suppress callout/contextmenu while preserving trackpad gestures", async () => {
  const sent: RemoteCommand[] = [];
  const snap = {
    ...idleSnapshot(),
    idle: false,
    playing: true,
    mediaId: "tt1234567",
    mediaTitle: "Sample",
    posterUrl: "https://image.tmdb.org/t/p/w780/poster.jpg",
  };
  const ui = await renderElement(
    <RemoteSurface
      client={{
        status: "connected",
        snapshot: snap,
        sendCommand: (cmd) => {
          sent.push(cmd);
          return true;
        },
      }}
      onLeave={() => {}}
    />,
  );
  try {
    sent.length = 0;
    const pad = document.querySelector<HTMLElement>('[role="application"]');
    assert.ok(pad);
    assert.equal(pad.style.touchAction, "none");
    const poster = pad.querySelector("img");
    assert.ok(poster);
    assert.equal(poster.draggable, false);

    const ctx = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(() => pad.dispatchEvent(ctx));
    assert.equal(ctx.defaultPrevented, true);

    const drag = new window.Event("dragstart", { bubbles: true, cancelable: true });
    await act(() => pad.dispatchEvent(drag));
    assert.equal(drag.defaultPrevented, true);

    // Trackpad move and tap continue to work normally.
    await dispatchPointer(pad, "pointerdown", { clientX: 10, clientY: 10 });
    await dispatchPointer(pad, "pointermove", { clientX: 30, clientY: 18 });
    await dispatchPointer(pad, "pointerup", { clientX: 30, clientY: 18 });
    await dispatchPointer(pad, "pointerdown", { clientX: 10, clientY: 10 });
    await dispatchPointer(pad, "pointerup", { clientX: 11, clientY: 11 });
    assert.deepEqual(sent, [
      { action: "pointer", phase: "move", dx: 20, dy: 8 },
      { action: "pointer", phase: "tap" },
    ]);
  } finally {
    await ui.unmount();
  }
});

test("TouchpadSurface standalone preserves contextmenu prevention and tap", async () => {
  const gestures: unknown[] = [];
  const ui = await renderElement(
    <TouchpadSurface onPointerCommand={(cmd) => gestures.push(cmd)} />,
  );
  try {
    const pad = document.querySelector<HTMLElement>('[role="application"]');
    assert.ok(pad);
    const ctx = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(() => pad.dispatchEvent(ctx));
    assert.equal(ctx.defaultPrevented, true);
    await dispatchPointer(pad, "pointerdown");
    await dispatchPointer(pad, "pointerup");
    assert.deepEqual(gestures, [{ action: "pointer", phase: "tap" }]);
  } finally {
    await ui.unmount();
  }
});
