import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import * as React from "react";
import { renderElement, act } from "./helpers/picker-dom.tsx";
import {
  DPAD_HOLD_INITIAL_DELAY_MS,
  DPAD_HOLD_START_INTERVAL_MS,
  DPAD_HOLD_ACCEL_STEP_MS,
  DPAD_HOLD_MIN_INTERVAL_MS,
} from "../src/views/mobile/use-dpad-hold.ts";
import { HOST_NAV_REPEAT_MIN_MS, injectHostNav } from "../src/lib/remote/inject-host-nav.ts";
import { useKeyboardNavigation } from "../src/lib/keyboard-navigation.ts";
import type { RemoteCommand } from "../src/lib/remote/protocol.ts";

const hook = registerHooks({
  load(url, context, next) {
    if (url.endsWith("/components/harbor-loader.tsx"))
      return { format: "module", shortCircuit: true, source: "export const HarborLoader=()=>null" };
    if (url.endsWith("/player/cast-icon.tsx"))
      return { format: "module", shortCircuit: true, source: "export const CastIcon=()=>null" };
    if (url.endsWith("/hover-preview/preview-data.ts")) {
      return {
        format: "module",
        shortCircuit: true,
        source:
          "export const assemblePreviewData=()=>({isFinal:()=>true,data:()=>({}),markOpened(){},onFinal(){},cancel(){}})",
      };
    }
    if (url.endsWith("/remote/music-session.ts")) {
      return {
        format: "module",
        shortCircuit: true,
        source: "export const buildRemoteMusicState=()=>null, dispatchMusicCommand=()=>{}",
      };
    }
    if (url.endsWith("/remote/library-commands.ts")) {
      return {
        format: "module",
        shortCircuit: true,
        source: "export function runLibraryAction(){}",
      };
    }
    const stubs: Record<string, string> = {
      "mobile-remote":
        "export const commands=[]; export const useMobileRemote=()=>({connected:true,snapshot:{playing:false,idle:true,positionSec:0,volume:1,muted:false,target:{label:'test'}},sendCommand:cmd=>{commands.push(cmd); return true;}})",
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

const { noteScrollActivity } = await import("../src/lib/scroll-activity.ts");
const { DpadRemote } = await import("../src/views/mobile/dpad-remote.tsx");
const { dispatchRemoteCommand } = await import("../src/lib/remote/session.ts");
const {
  closeHoverPreview,
  getHoverPreviewSnapshot,
  hoverPreviewBlur,
  hoverPreviewFocus,
  setHoverPreviewGates,
} = await import("../src/lib/hover-preview/store.ts");
const { commands } = (await import("../src/views/mobile/mobile-remote.tsx")) as unknown as {
  commands: RemoteCommand[];
};
hook.deregister();

Object.assign(globalThis, {
  HTMLInputElement: window.HTMLInputElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLSelectElement: window.HTMLSelectElement,
});
document.hasFocus = () => true;

const DIR_CLIPS = {
  up: "50% 47%",
  right: "53% 50%",
  down: "50% 53%",
  left: "47% 50%",
} as const;

function dpadButton(dir: keyof typeof DIR_CLIPS): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>(`button[style*="${DIR_CLIPS[dir]}"]`);
  assert.ok(el, `expected D-pad button for ${dir}`);
  return el;
}

function dispatchPointer(target: EventTarget, type: string) {
  const event = new window.MouseEvent(type, {
    bubbles: type !== "pointerleave",
    cancelable: true,
    button: 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    isPrimary: { value: true },
    pointerType: { value: "touch" },
  });
  return act(() => {
    target.dispatchEvent(event);
  });
}

function setRect(el: HTMLElement, x: number, y: number, w = 120, h = 180) {
  const rect = new window.DOMRect(x, y, w, h);
  el.getBoundingClientRect = () => rect;
  el.getClientRects = () => [rect] as unknown as DOMRectList;
}

function createAnimeShelfFixture(scrollCalls: Array<{ id: string; behavior?: ScrollBehavior }>) {
  const main = document.createElement("main");
  main.setAttribute("data-catalog-page", "");
  setRect(main, 0, 0, 1280, 720);

  const cards: HTMLButtonElement[][] = [];
  for (let rowIdx = 0; rowIdx < 2; rowIdx++) {
    const anchor = document.createElement("div");
    anchor.setAttribute("data-scroll-anchor", `row:anime-${rowIdx}`);
    const shell = document.createElement("div");
    shell.className = "harbor-row-shell";
    const track = document.createElement("div");
    track.className = "harbor-row-track";
    const rowCards: HTMLButtonElement[] = [];

    for (let colIdx = 0; colIdx < 5; colIdx++) {
      const cell = document.createElement("div");
      const btn = document.createElement("button");
      const id = `r${rowIdx}-c${colIdx}`;
      btn.id = id;
      btn.setAttribute("data-media-card", "");
      const previewAnchor = document.createElement("div");
      previewAnchor.setAttribute("data-preview-anchor", "");
      setRect(previewAnchor, 40 + colIdx * 150, 100 + rowIdx * 240, 120, 180);
      btn.append(previewAnchor);
      setRect(btn, 40 + colIdx * 150, 100 + rowIdx * 240, 120, 180);
      setRect(cell, 40 + colIdx * 150, 100 + rowIdx * 240, 120, 180);

      const origMatches = btn.matches.bind(btn);
      btn.matches = (selector: string) =>
        selector === ":focus-visible" ? document.activeElement === btn : origMatches(selector);
      btn.scrollIntoView = (opts?: boolean | ScrollIntoViewOptions) => {
        scrollCalls.push({
          id,
          behavior: typeof opts === "object" ? opts.behavior : undefined,
        });
      };

      const meta = { id, type: "series" as const, name: `Anime ${id}` };
      btn.addEventListener("focus", () => hoverPreviewFocus(meta, btn));
      btn.addEventListener("blur", () => hoverPreviewBlur(btn));

      cell.append(btn);
      track.append(cell);
      rowCards.push(btn);
    }

    shell.append(track);
    anchor.append(shell);
    main.append(anchor);
    cards.push(rowCards);
  }

  document.body.append(main);
  return {
    main,
    cards,
    cleanup: () => {
      main.remove();
    },
  };
}

function previewId(): string | null {
  const snap = getHoverPreviewSnapshot();
  return snap.status === "open" ? (snap.payload?.meta.id ?? null) : null;
}

function installFakeTimers(t: test.TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 10_000 });
  const origSet = window.setTimeout;
  const origClear = window.clearTimeout;
  window.setTimeout = globalThis.setTimeout as unknown as typeof window.setTimeout;
  window.clearTimeout = globalThis.clearTimeout as unknown as typeof window.clearTimeout;
  t.after(() => {
    window.setTimeout = origSet;
    window.clearTimeout = origClear;
  });
}

test("D-pad emits plain nav on initial tap and repeat:true only on hold ticks", async (t) => {
  installFakeTimers(t);
  commands.length = 0;
  const ui = await renderElement(<DpadRemote />);
  try {
    const right = dpadButton("right");
    await dispatchPointer(right, "pointerdown");
    assert.deepEqual(commands, [{ action: "nav", key: "right" }]);

    await act(() => t.mock.timers.tick(DPAD_HOLD_INITIAL_DELAY_MS));
    assert.deepEqual(commands, [
      { action: "nav", key: "right" },
      { action: "nav", key: "right", repeat: true },
    ]);

    const secondInterval = DPAD_HOLD_START_INTERVAL_MS - DPAD_HOLD_ACCEL_STEP_MS;
    await act(() => t.mock.timers.tick(secondInterval));
    assert.equal(commands.length, 3);
    assert.deepEqual(commands[2], { action: "nav", key: "right", repeat: true });
    assert.ok(DPAD_HOLD_MIN_INTERVAL_MS >= HOST_NAV_REPEAT_MIN_MS);

    await dispatchPointer(right, "pointerup");
    await act(() => right.click());
    await act(() => t.mock.timers.tick(1000));
    assert.equal(commands.length, 3);
  } finally {
    await ui.unmount();
  }
});

test("held remote nav paces bursts, avoids smooth-scroll restarts and suppresses previews while preserving single taps", async (t) => {
  installFakeTimers(t);
  setHoverPreviewGates({
    enabled: true,
    finePointer: true,
    viewClear: true,
    searchClosed: true,
    menuClosed: true,
  });
  const scrollCalls: Array<{ id: string; behavior?: ScrollBehavior }> = [];
  const fixture = createAnimeShelfFixture(scrollCalls);

  try {
    fixture.cards[0][0].focus();
    // Single tap: smooth scroll and preview can open once rested.
    await dispatchRemoteCommand({ action: "nav", key: "right" });
    assert.equal(document.activeElement, fixture.cards[0][1]);
    assert.equal(scrollCalls.at(-1)?.behavior, "smooth");

    t.mock.timers.tick(700);
    assert.equal(previewId(), "r0-c1", "single tap should still open hover preview after dwell");

    // Hold repeat starts: closes open preview immediately and uses non-smooth scroll.
    await dispatchRemoteCommand({ action: "nav", key: "right", repeat: true });
    assert.equal(document.activeElement, fixture.cards[0][2]);
    assert.equal(scrollCalls.at(-1)?.behavior, "instant");
    assert.equal(previewId(), null, "open preview must close as soon as hold repeat starts");
    assert.equal(document.documentElement.getAttribute("data-nav-repeating"), "true");

    // Stacked Wi-Fi burst arriving faster than HOST_NAV_REPEAT_MIN_MS must not jump multiple cards.
    t.mock.timers.tick(15);
    await dispatchRemoteCommand({ action: "nav", key: "right", repeat: true });
    t.mock.timers.tick(15);
    await dispatchRemoteCommand({ action: "nav", key: "right", repeat: true });
    assert.equal(
      document.activeElement,
      fixture.cards[0][2],
      "queued repeat burst must be dropped",
    );

    // Properly spaced repeat advances cleanly one card without opening previews.
    t.mock.timers.tick(HOST_NAV_REPEAT_MIN_MS);
    await dispatchRemoteCommand({ action: "nav", key: "right", repeat: true });
    assert.equal(document.activeElement, fixture.cards[0][3]);
    assert.equal(scrollCalls.at(-1)?.behavior, "instant");

    // Vertical hold repeat moves to the next row cleanly with non-smooth scroll and no preview.
    t.mock.timers.tick(HOST_NAV_REPEAT_MIN_MS);
    await dispatchRemoteCommand({ action: "nav", key: "down", repeat: true });
    assert.equal(document.activeElement, fixture.cards[1][3]);
    assert.equal(scrollCalls.at(-1)?.behavior, "instant");
    assert.equal(previewId(), null);

    // After releasing the hold and letting the idle window settle, the final card starts its normal dwell.
    t.mock.timers.tick(600);
    assert.equal(document.documentElement.getAttribute("data-nav-repeating"), null);
    assert.equal(previewId(), null);

    // Next single tap restores smooth scroll and hover preview on rest.
    await dispatchRemoteCommand({ action: "nav", key: "left" });
    assert.equal(document.activeElement, fixture.cards[1][2]);
    assert.equal(scrollCalls.at(-1)?.behavior, "smooth");
    t.mock.timers.tick(700);
    assert.equal(previewId(), "r1-c2");
  } finally {
    closeHoverPreview("hard");
    fixture.cleanup();
  }
});

test("older remote without repeat field keeps every tap, avoids smooth-scroll restart and suppresses sustained hold previews", async (t) => {
  installFakeTimers(t);
  setHoverPreviewGates({
    enabled: true,
    finePointer: true,
    viewClear: true,
    searchClosed: true,
    menuClosed: true,
  });
  const scrollCalls: Array<{ id: string; behavior?: ScrollBehavior }> = [];
  const fixture = createAnimeShelfFixture(scrollCalls);

  try {
    fixture.cards[0][0].focus();
    // 1st press (older remote omits repeat): smooth scroll.
    await dispatchRemoteCommand({ action: "nav", key: "right" });
    assert.equal(document.activeElement, fixture.cards[0][1]);
    assert.equal(scrollCalls.at(-1)?.behavior, "smooth");

    // 2nd rapid tap in same direction: NOT dropped, switches scroll to instant.
    t.mock.timers.tick(180);
    await dispatchRemoteCommand({ action: "nav", key: "right" });
    assert.equal(document.activeElement, fixture.cards[0][2]);
    assert.equal(scrollCalls.at(-1)?.behavior, "instant");

    // 3rd rapid press in same direction (old remote hold): NOT dropped, enters repeat suppression.
    t.mock.timers.tick(120);
    await dispatchRemoteCommand({ action: "nav", key: "right" });
    assert.equal(document.activeElement, fixture.cards[0][3]);
    assert.equal(scrollCalls.at(-1)?.behavior, "instant");
    assert.equal(document.documentElement.getAttribute("data-nav-repeating"), "true");

    t.mock.timers.tick(400);
    noteScrollActivity();
    t.mock.timers.tick(20);
    assert.equal(previewId(), null);
    t.mock.timers.tick(160);
    t.mock.timers.tick(700);
    assert.equal(previewId(), "r0-c3", "the final card regains its preview after rapid taps");
  } finally {
    closeHoverPreview("hard");
    fixture.cleanup();
  }
});

test("Big Picture receives real repeat flag and player wake/select guard remains intact", async (t) => {
  installFakeTimers(t);
  const bpRoot = document.createElement("div");
  bpRoot.setAttribute("data-bp-root", "");
  setRect(bpRoot, 0, 0, 1280, 720);
  document.body.append(bpRoot);

  const received: Array<{ key: string; repeat: boolean }> = [];
  const onKey = (e: KeyboardEvent) => {
    received.push({ key: e.key, repeat: e.repeat });
    e.preventDefault();
  };
  window.addEventListener("keydown", onKey, true);
  try {
    injectHostNav("down", false);
    t.mock.timers.tick(HOST_NAV_REPEAT_MIN_MS);
    injectHostNav("down", true);
    assert.deepEqual(received, [
      { key: "ArrowDown", repeat: false },
      { key: "ArrowDown", repeat: true },
    ]);
  } finally {
    window.removeEventListener("keydown", onKey, true);
    bpRoot.remove();
  }

  // Player wake + hidden select guard.
  const player = document.createElement("div");
  player.setAttribute("data-harbor-player", "");
  const play = document.createElement("button");
  const secondary = document.createElement("button");
  setRect(play, 200, 500, 90, 40);
  setRect(secondary, 200, 300, 90, 40);
  play.scrollIntoView = () => {};
  secondary.scrollIntoView = () => {};
  player.append(play, secondary);
  document.body.append(player);

  let wakes = 0;
  let clicks = 0;
  play.onclick = () => {
    clicks++;
  };
  const wake = () => {
    wakes++;
    document.documentElement.setAttribute("data-player-chrome-visible", "");
  };
  window.addEventListener("harbor:controller-activity", wake);
  document.documentElement.setAttribute("data-player-chrome-mounted", "");

  try {
    play.focus();
    injectHostNav("select");
    assert.equal(wakes, 1);
    assert.equal(clicks, 0, "hidden select must wake chrome without clicking play");

    injectHostNav("up");
    assert.equal(document.activeElement, secondary);
  } finally {
    window.removeEventListener("harbor:controller-activity", wake);
    document.documentElement.removeAttribute("data-player-chrome-mounted");
    document.documentElement.removeAttribute("data-player-chrome-visible");
    player.remove();
  }
});

test("keyboard navigation keeps single arrow smooth and uses instant scroll without previews on held repeat", async (t) => {
  installFakeTimers(t);
  setHoverPreviewGates({
    enabled: true,
    finePointer: true,
    viewClear: true,
    searchClosed: true,
    menuClosed: true,
  });
  const scrollCalls: Array<{ id: string; behavior?: ScrollBehavior }> = [];
  const fixture = createAnimeShelfFixture(scrollCalls);

  function KeyHost() {
    useKeyboardNavigation({ enabled: true, wrap: false });
    return null;
  }
  const ui = await renderElement(<KeyHost />);

  try {
    fixture.cards[0][0].focus();
    await act(() => {
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "ArrowRight",
          code: "ArrowRight",
          bubbles: true,
          cancelable: true,
          repeat: false,
        }),
      );
    });
    assert.equal(document.activeElement, fixture.cards[0][1]);
    assert.equal(scrollCalls.at(-1)?.behavior, "smooth");

    t.mock.timers.tick(700);
    assert.equal(previewId(), "r0-c1");

    // Held keyboard arrow: closes preview, switches to instant scroll, never drops repeats.
    await act(() => {
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "ArrowRight",
          code: "ArrowRight",
          bubbles: true,
          cancelable: true,
          repeat: true,
        }),
      );
    });
    assert.equal(document.activeElement, fixture.cards[0][2]);
    assert.equal(scrollCalls.at(-1)?.behavior, "instant");
    assert.equal(previewId(), null);

    // Even a fast keyboard repeat (40ms) is preserved without throttling.
    t.mock.timers.tick(40);
    await act(() => {
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "ArrowRight",
          code: "ArrowRight",
          bubbles: true,
          cancelable: true,
          repeat: true,
        }),
      );
    });
    assert.equal(document.activeElement, fixture.cards[0][3]);
    assert.equal(scrollCalls.at(-1)?.behavior, "instant");
    assert.equal(previewId(), null);
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    assert.equal(document.documentElement.hasAttribute("data-nav-repeating"), false);
  } finally {
    closeHoverPreview("hard");
    await ui.unmount();
    fixture.cleanup();
  }
});
