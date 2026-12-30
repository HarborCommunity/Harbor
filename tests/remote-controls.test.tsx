import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import postcss from "postcss";
import * as React from "react";
import { renderElement, act } from "./helpers/picker-dom.tsx";
import { injectHostNav } from "../src/lib/remote/inject-host-nav.ts";
import { tvFocus, tvHover } from "../src/lib/keyboard-navigation.ts";
import { TouchpadSurface } from "../src/views/mobile/touchpad-surface.tsx";
import { idleSnapshot } from "../src/lib/remote/protocol.ts";
import type { RemotePlaybackBinding } from "../src/lib/remote/session.ts";

// Isolate the mobile socket, sheets and library integrations from the real controls.
const hook = registerHooks({
  load(url, context, next) {
    if (url.endsWith("/components/harbor-loader.tsx"))
      return { format: "module", shortCircuit: true, source: "export const HarborLoader=()=>null" };
    if (url.endsWith("/player/cast-icon.tsx"))
      return { format: "module", shortCircuit: true, source: "export const CastIcon=()=>null" };
    const stubs: Record<string, string> = {
      "mobile-remote":
        "export const commands=[]; export const useMobileRemote=()=>({connected:true,snapshot:{playing:true,idle:false,target:{label:'test'}},sendCommand:cmd=>commands.push(cmd)})",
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
    if (url.endsWith("/remote/music-session.ts"))
      return {
        format: "module",
        shortCircuit: true,
        source: "export const buildRemoteMusicState=()=>null, dispatchMusicCommand=()=>{}",
      };
    if (url.endsWith("/remote/library-commands.ts"))
      return {
        format: "module",
        shortCircuit: true,
        source: "export function runLibraryAction(){}",
      };
    return next(url, context);
  },
});
const { registerRemotePlayback, dispatchRemoteCommand } =
  await import("../src/lib/remote/session.ts");
const { controlRemote, releaseRemote } = await import("../src/lib/devices/remote-host.ts");
const { DpadRemote } = await import("../src/views/mobile/dpad-remote.tsx");
const { commands } = (await import("../src/views/mobile/mobile-remote.tsx")) as unknown as {
  commands: Parameters<typeof dispatchRemoteCommand>[0][];
};
const { RemoteApp, RemoteSurface } = await import("../src/views/remote-app.tsx");
hook.deregister();

Object.assign(globalThis, {
  HTMLInputElement: window.HTMLInputElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
});
test("phone down shows focus and stops at the last visible row with TV keys off", () => {
  const rows = [0, 1, 2].map((i) => {
    const el = document.createElement("button");
    document.body.append(el);
    const rect = new window.DOMRect(20, 30 + i * 60, 90, 40);
    el.getBoundingClientRect = () => rect;
    el.getClientRects = () => [rect] as unknown as DOMRectList;
    el.scrollIntoView = () => {};
    return el;
  });
  try {
    rows[1].hidden = true;
    tvFocus(rows[0]);
    assert.equal(rows[0].hasAttribute("data-tv-focused"), false);
    injectHostNav("down");
    assert.equal(document.activeElement, rows[2]);
    assert.equal(rows[2].getAttribute("data-tv-focused"), "true");
    const clicks: number[] = [];
    rows.forEach(
      (row, i) =>
        (row.onclick = () => {
          clicks.push(i);
        }),
    );
    tvHover(rows[0]);
    injectHostNav("select");
    assert.deepEqual(clicks, [2]);
    injectHostNav("down");
    assert.equal(document.activeElement, rows[2]);
  } finally {
    rows.forEach((el) => el.remove());
  }
});

function padEvents(pad: HTMLElement) {
  return (type: string, x = 0, y = 0, id = 1) =>
    act(() =>
      pad.dispatchEvent(
        Object.assign(new window.MouseEvent(type, { bubbles: true, clientX: x, clientY: y }), {
          pointerId: id,
        }),
      ),
    );
}

test("two-finger gestures lock direction and suppress trailing taps and moves", async () => {
  const events: unknown[] = [];
  const ui = await renderElement(
    <RemoteSurface
      client={{
        status: "connected",
        snapshot: idleSnapshot(),
        sendCommand: (cmd) => events.push(cmd),
      }}
      onLeave={() => assert.fail("Back must navigate on the host")}
    />,
  );
  try {
    events.length = 0;
    const send = padEvents(document.querySelector<HTMLElement>('[role="application"]')!);
    const start = async () => {
      await send("pointerdown");
      await send("pointerdown", 40, 0, 2);
    };
    await start();
    await send("pointermove", 0, -20);
    await send("pointermove", 40, -20, 2);
    await send("pointerup", 90, -20);
    await send("pointermove", 130, -20, 2);
    await send("pointerup", 130, -20, 2);
    assert.deepEqual(events, [{ action: "pointer", phase: "scroll", dy: 20 }]);
    await start();
    await send("pointermove", 90, 1);
    await send("pointermove", 130, 1, 2);
    assert.equal(events.length, 1);
    await send("pointerup", 90, 1);
    await send("pointerup", 130, 1, 2);
    assert.deepEqual(events[1], { action: "nav", key: "back" });
    for (const end of ["pointercancel", "lostpointercapture", "pointerup"]) {
      await start();
      await send("pointermove", 100, 0);
      await send(end, 100, 0);
      await send("pointerup", 40, 0, 2);
    }
    await start();
    await send("pointerdown", 0, 0, 3);
    await send("pointerup", 0, 0, 3);
    await send("pointerup");
    await send("pointerup", 40, 0, 2);
    assert.equal(events.length, 2);
  } finally {
    await ui.unmount();
  }
});

test("touchpad tracks the release position, cancellation and immediate taps", async () => {
  const gestures: unknown[] = [];
  const ui = await renderElement(
    <TouchpadSurface onPointerCommand={(cmd) => gestures.push(cmd)} />,
  );
  try {
    const pad = document.querySelector<HTMLElement>('[role="application"]')!;
    pad.setPointerCapture = () => {
      throw new Error("implicit capture only");
    };

    const send = padEvents(pad);
    await send("pointerdown");
    await send("pointercancel");
    assert.deepEqual(gestures, []);
    await send("pointerdown");
    await send("pointerup", 3, 26);
    await send("pointerdown");
    await send("pointerup", 2, 1);
    assert.deepEqual(gestures.splice(0), [
      { action: "pointer", phase: "move", dx: 3, dy: 26 },
      { action: "pointer", phase: "tap" },
    ]);
    await send("pointerdown");
    await send("pointermove", 0, -50, 2);
    await send("lostpointercapture");
    await send("pointerup", 0, -50);
    await send("pointerdown");
    await send("pointermove", 67, 4);
    await send("pointerup", 82, 2);
    await send("pointerdown");
    await send("pointerup", -44, 5);
    await send("pointerdown");
    await send("pointerup", 5, -42);
    await send("pointerdown");
    await send("pointerup", 18, 0);
    assert.deepEqual(gestures, [
      { action: "pointer", phase: "move", dx: 67, dy: 4 },
      { action: "pointer", phase: "move", dx: 15, dy: -2 },
      { action: "pointer", phase: "move", dx: -44, dy: 5 },
      { action: "pointer", phase: "move", dx: 5, dy: -42 },
      { action: "pointer", phase: "move", dx: 18, dy: 0 },
    ]);
  } finally {
    await ui.unmount();
  }
});

test("toggle honors the pause icon during loading and ready", async () => {
  const calls: string[] = [];
  try {
    for (const status of ["loading", "ready", "playing", "paused"]) {
      registerRemotePlayback({
        snap: { status },
        bridge: {
          pause: () => calls.push("pause"),
          play: async () => {
            calls.push("play");
          },
        },
      } as unknown as RemotePlaybackBinding);
      await dispatchRemoteCommand({ action: "togglePlayback" });
    }
    assert.deepEqual(calls, ["pause", "pause", "pause", "play"]);
    calls.length = 0;
    for (const castPlaying of [true, false]) {
      registerRemotePlayback({
        snap: { status: castPlaying ? "paused" : "playing" },
        castDevice: { id: "fixture", name: "test", kind: "chromecast" },
        castPlaying,
        pauseCast: async () => {
          calls.push("pauseCast");
        },
        playCast: async () => {
          calls.push("playCast");
        },
      } as unknown as RemotePlaybackBinding);
      await dispatchRemoteCommand({ action: "togglePlayback" });
    }
    assert.deepEqual(calls, ["pauseCast", "playCast"]);
  } finally {
    registerRemotePlayback(null);
  }
});

test("D-pad down and pause send the displayed actions to the player", async () => {
  const ui = await renderElement(<DpadRemote />);
  let pauses = 0;
  try {
    const down = document.querySelector<HTMLButtonElement>('button[style*="50% 53%"]');
    const pause = document.querySelector('[style*="/remote-icons/pause.png"]')?.closest("button");
    assert.ok(down && pause);
    await act(() => down.click());
    await act(() => pause.click());
    assert.deepEqual(commands, [{ action: "nav", key: "down" }, { action: "pause" }]);
    registerRemotePlayback({
      snap: { status: "paused" },
      bridge: { pause: () => pauses++ },
    } as unknown as RemotePlaybackBinding);
    await dispatchRemoteCommand(commands[1]);
    assert.equal(pauses, 1);
  } finally {
    registerRemotePlayback(null);
    await ui.unmount();
  }
});

function visibleFixture<T extends HTMLElement>(el: T, x = 0, y = 0) {
  const rect = new window.DOMRect(x, y, 70, 40);
  el.getBoundingClientRect = () => rect;
  el.getClientRects = () => [rect] as unknown as DOMRectList;
  el.scrollIntoView = () => {};
  return el;
}

test("down scrolls the active main and skips parked layers", () => {
  const parked = document.createElement("main");
  parked.setAttribute("data-layer-inactive", "");
  const main = document.createElement("main");
  const button = visibleFixture(document.createElement("button"));
  main.append(button);
  document.body.append(parked, main);
  const scrolled: HTMLElement[] = [];
  for (const layer of [parked, main]) {
    Object.defineProperty(layer, "scrollHeight", { value: 1000 });
    layer.scrollBy = () => {
      scrolled.push(layer);
    };
  }
  try {
    button.focus();
    injectHostNav("down");
    assert.deepEqual(scrolled, [main]);
  } finally {
    parked.remove();
    main.remove();
  }
});

test("phone uses the visible Big Picture key handler and ignores a parked root", () => {
  const root = visibleFixture(document.createElement("div"));
  root.setAttribute("data-bp-root", "");
  document.body.append(root);
  const keys: string[] = [];
  const listen = (e: KeyboardEvent) => {
    keys.push(e.key);
    e.preventDefault();
  };
  window.addEventListener("keydown", listen, true);
  try {
    injectHostNav("down");
    injectHostNav("select");
    injectHostNav("back");
    root.setAttribute("aria-hidden", "true");
    injectHostNav("down");
    assert.deepEqual(keys, ["ArrowDown", "Enter", "Escape"]);
  } finally {
    window.removeEventListener("keydown", listen, true);
    root.remove();
  }
});

test("phone down from the hero stays on the next shelf even if a later shelf is aligned", () => {
  const hero = visibleFixture(document.createElement("button"), 10, 80);
  hero.setAttribute("data-tv-hero-zone", "");
  const first = visibleFixture(document.createElement("button"), 180, 160);
  const later = visibleFixture(document.createElement("button"), 10, 260);
  document.body.append(hero, first, later);
  try {
    hero.focus();
    injectHostNav("down");
    assert.equal(document.activeElement, first);
  } finally {
    hero.remove();
    first.remove();
    later.remove();
  }
});

test("active touchpad transport pauses through the shared mobile connection", async () => {
  commands.length = 0;
  const ui = await renderElement(<RemoteApp active onHome={() => {}} />);
  try {
    assert.deepEqual(commands.at(-1), { action: "pointer", phase: "show" });
    const button = document.querySelector<HTMLButtonElement>(
      "[data-remote-transport] [data-tv-initial-focus]",
    );
    assert.ok(button);
    assert.equal(document.activeElement, button);
    commands.length = 0;
    const send = padEvents(document.querySelector<HTMLElement>('[role="application"]')!);
    await send("pointerdown");
    await send("pointerdown", 40, 0, 2);
    await send("pointermove", 0, -30);
    await send("pointerup", 40, -30, 2);
    await send("pointerup", 0, -30);
    await act(() => button.click());
    assert.deepEqual(commands, [{ action: "pause" }]);
  } finally {
    await ui.unmount();
  }
  assert.deepEqual(commands.at(-1), { action: "pointer", phase: "hide" });
});

test("inactive touchpad tab never takes focus when playback starts", async () => {
  const ui = await renderElement(<RemoteApp active={false} onHome={() => {}} />);
  try {
    assert.ok(document.querySelector("[data-remote-transport]"));
    assert.equal(document.activeElement === document.body, true);
  } finally {
    await ui.unmount();
  }
});

test("select activates a navigation-only text field in one press", async () => {
  const field = visibleFixture(document.createElement("input"));
  field.setAttribute("data-search-nav-mode", "true");
  field.readOnly = true;
  document.body.append(field);
  try {
    field.focus();
    assert.equal(field.hasAttribute("data-remote-text-active"), false);
    await dispatchRemoteCommand({ action: "nav", key: "select" });
    assert.equal(field.readOnly, false);
    assert.equal(field.hasAttribute("data-remote-text-active"), true);
  } finally {
    field.remove();
  }
});

test("a paired app owns its pointer until that device is released", async () => {
  try {
    await controlRemote(-1, { action: "pointer", phase: "show" });
    releaseRemote(-2);
    assert.ok(document.querySelector("[data-remote-pointer]"));
    await controlRemote(-1, "release");
    assert.equal(document.querySelector("[data-remote-pointer]"), null);
  } finally {
    releaseRemote(-1);
  }
});

test("a locked player allows only the owning remote to dismiss its pointer", async () => {
  const { setPlayerInteractionLocked } = await import("@/lib/player/interaction-lock");
  await dispatchRemoteCommand({ action: "pointer", phase: "show" }, 7);
  try {
    const cursor = document.querySelector<HTMLElement>("[data-remote-pointer]");
    assert.ok(cursor);
    const before = cursor.style.transform;
    setPlayerInteractionLocked(true);
    await dispatchRemoteCommand({ action: "pointer", phase: "move", dx: 10, dy: 5 }, 7);
    assert.equal(cursor.style.transform, before);
    await dispatchRemoteCommand({ action: "pointer", phase: "hide" }, 8);
    assert.ok(cursor.isConnected);
    await dispatchRemoteCommand({ action: "pointer", phase: "hide" }, 7);
    assert.equal(cursor.isConnected, false);
  } finally {
    setPlayerInteractionLocked(false);
    await dispatchRemoteCommand({ action: "pointer", phase: "hide" }, 7);
  }
});

test("host pointer moves relative to the viewport and taps the hit target only", async () => {
  const button = document.createElement("button");
  document.body.append(button);
  let clicks = 0;
  let activity = 0;
  const wake = () => activity++;
  window.addEventListener("harbor:controller-activity", wake);
  button.onclick = () => {
    clicks++;
  };
  const hit = document.elementFromPoint;
  const points: number[][] = [];
  document.elementFromPoint = (x, y) => {
    points.push([x, y]);
    return button;
  };
  try {
    await dispatchRemoteCommand({ action: "pointer", phase: "show" }, 7);
    const cursor = document.querySelector<HTMLElement>("[data-remote-pointer]");
    assert.ok(cursor);
    const initialPosition = cursor.style.transform;
    assert.equal(cursor.style.pointerEvents, "none");
    await dispatchRemoteCommand({ action: "pointer", phase: "move", dx: 12, dy: -4 }, 7);
    assert.notEqual(cursor.style.transform, initialPosition);
    await dispatchRemoteCommand({ action: "pointer", phase: "hide" }, 8);
    await dispatchRemoteCommand({ action: "pointer", phase: "tap" }, 7);
    assert.deepEqual(points.at(-1), [window.innerWidth / 2 + 24, window.innerHeight / 2 - 8]);
    assert.equal(clicks, 1);
    assert.equal(activity, 2);
    await dispatchRemoteCommand({ action: "pause" });
    assert.equal(activity, 3);
    window.addEventListener("harbor:user-activity", (event) => event.preventDefault(), {
      once: true,
    });
    await dispatchRemoteCommand({ action: "pointer", phase: "tap" }, 7);
    assert.equal(clicks, 1);
    button.style.opacity = "0";
    await dispatchRemoteCommand({ action: "pointer", phase: "tap" }, 7);
    assert.equal(clicks, 1);
    button.style.opacity = "";
    button.disabled = true;
    await dispatchRemoteCommand({ action: "pointer", phase: "move", dx: -99999, dy: 99999 }, 7);
    await dispatchRemoteCommand({ action: "pointer", phase: "tap" }, 7);
    assert.deepEqual(points.at(-1), [0, window.innerHeight - 1]);
    assert.equal(clicks, 1);
    await dispatchRemoteCommand({ action: "pointer", phase: "hide" }, 7);
    assert.equal(cursor.isConnected, false);
  } finally {
    document.elementFromPoint = hit;
    window.removeEventListener("harbor:controller-activity", wake);
    button.remove();
  }
});

test("remote scroll stays under the cursor and ignores playback and inactive layers", async () => {
  const box = document.createElement("div");
  box.style.overflowY = "auto";
  Object.defineProperties(box, { scrollHeight: { value: 500 }, clientHeight: { value: 100 } });
  const target = document.createElement("span");
  box.append(target);
  document.body.append(box);
  const hit = document.elementFromPoint;
  document.elementFromPoint = () => target;
  const scroll = (dy: number, client = -1) =>
    controlRemote(client, { action: "pointer", phase: "scroll", dy });
  try {
    await controlRemote(-1, { action: "pointer", phase: "show" });
    const cursor = document.querySelector<HTMLElement>("[data-remote-pointer]");
    assert.ok(cursor);
    const position = cursor.style.transform;
    await scroll(20);
    assert.ok(box.scrollTop > 0);
    const top = box.scrollTop;
    window.addEventListener("harbor:user-activity", (event) => event.preventDefault(), {
      once: true,
    });
    await scroll(20);
    assert.equal(box.scrollTop, top);
    await scroll(NaN);
    await scroll(20, -2);
    releaseRemote(-2);
    assert.ok(cursor.isConnected);
    registerRemotePlayback({
      src: { meta: { id: "test", name: "Test", type: "movie" } },
      snap: { status: "playing" },
    } as unknown as RemotePlaybackBinding);
    await scroll(20);
    registerRemotePlayback(null);
    for (const attr of ["data-harbor-player", "data-layer-inactive", "inert"]) {
      box.setAttribute(attr, "");
      await scroll(20);
      box.removeAttribute(attr);
    }
    assert.equal(box.scrollTop, top);
    assert.equal(cursor.style.transform, position);
    releaseRemote(-1);
    assert.equal(cursor.isConnected, false);
  } finally {
    registerRemotePlayback(null);
    releaseRemote(-1);
    document.elementFromPoint = hit;
    box.remove();
  }
});

// Exercise the selectors the app actually ships, including Tailwind's named groups.
async function hoverSelectors() {
  const plugin = realpathSync(new URL("../node_modules/@tailwindcss/vite", import.meta.url));
  const { compile, optimize } = createRequire(plugin + "/package.json")("@tailwindcss/node");
  const base = realpathSync(new URL("../src", import.meta.url));
  const sheet = await compile(readFileSync(base + "/index.css", "utf8"), {
    base,
    onDependency() {},
  });
  const css = optimize(
    sheet.build(["group-hover:opacity-100", "group-hover/x:opacity-100", "hover:opacity-100"]),
  );
  const selectors: string[] = [];
  postcss.parse(css.code).walkRules((rule) => {
    if (rule.parent?.type === "atrule" && rule.parent.name === "media") return;
    for (const selector of rule.selectors) {
      if (selector.startsWith(".group-hover") || selector.startsWith(".hover\\:"))
        selectors.push(selector);
    }
  });
  assert.ok(selectors.length >= 3);
  return (el: Element) => selectors.some((selector) => el.matches(selector));
}

test("trackpad hovering a card reveals group controls and enters the preview without activation", async () => {
  const highlighted = await hoverSelectors();
  const events: string[] = [];
  const view = await renderElement(
    <button
      className="group group/x hover:opacity-100"
      data-preview-anchor
      onPointerEnter={() => events.push("preview")}
      onPointerLeave={() => events.push("leave")}
      onMouseEnter={() => events.push("mouse")}
      onClick={() => events.push("click")}
    >
      <span className="group-hover:opacity-100" />
      <i className="group-hover/x:opacity-100" />
      <img />
    </button>,
  );
  const card = document.querySelector<HTMLButtonElement>("#root button")!;
  const hit = document.elementFromPoint;
  let target: Element | null = card.querySelector("img");
  document.elementFromPoint = () => target;
  const move = remoteMove;
  try {
    const controls = [card, card.querySelector("span")!, card.querySelector("i")!];
    assert.deepEqual(controls.map(highlighted), [false, false, false]);
    const focus = document.activeElement;
    await move();
    assert.deepEqual(events, ["preview", "mouse"]);
    assert.deepEqual(controls.map(highlighted), [true, true, true]);
    assert.ok(target!.matches("[data-remote-hover]"));
    assert.equal(document.activeElement, focus);
    target = card.querySelector("span");
    await move();
    assert.deepEqual(events, ["preview", "mouse"]);
    assert.equal(card.querySelector("img")!.hasAttribute("data-remote-hover"), false);
    target = null;
    await move();
    assert.deepEqual(events, ["preview", "mouse", "leave"]);
    assert.deepEqual(controls.map(highlighted), [false, false, false]);
    assert.equal(document.querySelector("[data-remote-hover]"), null);
  } finally {
    releaseRemote(-1);
    document.elementFromPoint = hit;
    await view.unmount();
  }
});

async function remoteMove(client = -1) {
  await controlRemote(client, { action: "pointer", phase: "move", dx: 2, dy: 3 });
  await nextFrame();
}
const nextFrame = () => new Promise((resolve) => window.requestAnimationFrame(resolve));

test("hover follows scroll, nested hits and overlays without moving focus or activating the player", async () => {
  const hit = document.elementFromPoint;
  const box = document.createElement("div");
  box.style.overflowY = "auto";
  Object.defineProperties(box, { scrollHeight: { value: 500 }, clientHeight: { value: 100 } });
  const first = document.createElement("button");
  const second = document.createElement("button");
  const dialog = document.createElement("div");
  dialog.setAttribute("aria-modal", "true");
  dialog.getBoundingClientRect = () => new window.DOMRect(0, 0, 400, 300);
  dialog.getClientRects = () => [dialog.getBoundingClientRect()] as unknown as DOMRectList;
  const field = document.createElement("input");
  box.append(first, second);
  document.body.append(box, field);
  field.focus();
  let target: Element = first;
  document.elementFromPoint = () => target;
  const moves: number[][] = [];
  const activation: string[] = [];
  for (const type of ["click", "pointerdown", "mousedown", "wheel", "mousemove"])
    box.addEventListener(type, () => activation.push(type));
  first.setAttribute("data-preview-anchor", "");
  first.onpointermove = (e) => moves.push([e.clientX, e.clientY, e.buttons]);
  try {
    await remoteMove();
    assert.deepEqual(moves, [[window.innerWidth / 2 + 4, window.innerHeight / 2 + 6, 0]]);
    assert.ok(first.hasAttribute("data-remote-hover"));
    await controlRemote(-1, { action: "pointer", phase: "scroll", dy: 10 });
    target = second;
    await nextFrame();
    assert.equal(box.scrollTop, 20);
    assert.equal(first.hasAttribute("data-remote-hover"), false);
    assert.ok(second.hasAttribute("data-remote-hover"));
    target = first;
    box.dispatchEvent(new Event("scroll"));
    await nextFrame();
    assert.ok(first.hasAttribute("data-remote-hover"));
    assert.equal(moves.length, 1, "scroll does not fake movement");
    document.body.append(dialog);
    await Promise.resolve();
    await nextFrame();
    assert.equal(box.hasAttribute("data-remote-hover"), false);
    await controlRemote(-1, { action: "pointer", phase: "tap" });
    target = dialog;
    await remoteMove();
    assert.ok(dialog.hasAttribute("data-remote-hover"));
    dialog.remove();
    target = first;
    for (const attr of [
      "data-harbor-player",
      "data-layer-inactive",
      "inert",
      "hidden",
      "data-page-leaving",
    ]) {
      box.setAttribute(attr, "");
      await remoteMove();
      assert.equal(first.hasAttribute("data-remote-hover"), false, attr);
      box.removeAttribute(attr);
    }
    assert.equal(dialog.hasAttribute("data-remote-hover"), false);
    assert.deepEqual(activation, []);
    assert.equal(document.activeElement, field);
    assert.equal(moves.length, 1);
  } finally {
    releaseRemote(-1);
    document.elementFromPoint = hit;
    box.remove();
    dialog.remove();
    field.remove();
  }
});

test("only the live owner can leave a hover, and local input or D-pad takes over", async () => {
  const hit = document.elementFromPoint;
  const button = document.createElement("button");
  document.body.append(button);
  document.elementFromPoint = () => button;
  const hovered = () => button.hasAttribute("data-remote-hover");
  let leaves = 0;
  button.addEventListener("pointerleave", () => leaves++);
  try {
    await remoteMove();
    releaseRemote(-2);
    assert.ok(hovered());
    await remoteMove(-2);
    assert.equal(leaves, 1);
    releaseRemote(-1);
    assert.ok(hovered());
    window.dispatchEvent(new Event("scroll"));
    releaseRemote(-2);
    await nextFrame();
    assert.equal(hovered(), false);
    assert.equal(leaves, 2);
    for (const event of [
      new MouseEvent("mousemove", { movementX: 2 }),
      new KeyboardEvent("keydown", { key: "Tab" }),
      new Event("blur"),
    ]) {
      await remoteMove();
      assert.ok(hovered());
      window.dispatchEvent(event);
      assert.equal(hovered(), false);
    }
    await remoteMove();
    await controlRemote(-1, { action: "nav", key: "back" });
    assert.equal(hovered(), false);
    await remoteMove();
    window.addEventListener("harbor:user-activity", (event) => event.preventDefault(), {
      once: true,
    });
    await remoteMove();
    assert.equal(hovered(), false);
    await remoteMove();
    await controlRemote(-1, { action: "pointer", phase: "hide" });
    assert.equal(hovered(), false);
  } finally {
    releaseRemote(-1);
    releaseRemote(-2);
    button.remove();
    document.elementFromPoint = hit;
  }
});

test("remote taps and scroll reach modal scrims and portaled menus but not the covered page", async () => {
  const hit = document.elementFromPoint;
  const page = document.createElement("button");
  const backdrop = document.createElement("div");
  backdrop.className = "fixed";
  const scrim = document.createElement("div");
  const dialog = document.createElement("div");
  dialog.setAttribute("aria-modal", "true");
  dialog.getBoundingClientRect = () => new window.DOMRect(0, 0, 400, 300);
  dialog.getClientRects = () => [dialog.getBoundingClientRect()] as unknown as DOMRectList;
  backdrop.append(scrim, dialog);
  const menu = document.createElement("div");
  menu.style.overflowY = "auto";
  Object.defineProperties(menu, { scrollHeight: { value: 500 }, clientHeight: { value: 100 } });
  const item = document.createElement("button");
  menu.append(item);
  document.body.append(page, backdrop, menu);
  const taps: EventTarget[] = [];
  const record = (event: Event) => taps.push(event.target!);
  document.addEventListener("click", record);
  let target: Element = page;
  document.elementFromPoint = () => target;
  const tap = () => controlRemote(-1, { action: "pointer", phase: "tap" });
  try {
    await remoteMove();
    await tap();
    assert.deepEqual(taps, []);
    for (target of [scrim, backdrop]) await tap();
    assert.deepEqual(taps, [scrim, backdrop]);
    target = item;
    menu.setAttribute("data-back-layer", "");
    menu.setAttribute("data-tv-focus-scope", "");
    await remoteMove();
    assert.ok(item.hasAttribute("data-remote-hover"));
    await controlRemote(-1, { action: "pointer", phase: "scroll", dy: 7 });
    assert.equal(menu.scrollTop, 14);
    await tap();
    menu.removeAttribute("data-back-layer");
    menu.removeAttribute("data-tv-focus-scope");
    menu.setAttribute("role", "menu");
    await tap();
    assert.deepEqual(taps, [scrim, backdrop, item, item]);
  } finally {
    releaseRemote(-1);
    document.removeEventListener("click", record);
    document.elementFromPoint = hit;
    page.remove();
    backdrop.remove();
    menu.remove();
  }
});

test("disabled card controls keep the parent hovered without gaining activation", async () => {
  const hit = document.elementFromPoint;
  const card = document.createElement("div");
  const button = document.createElement("button");
  const icon = document.createElement("span");
  button.append(icon);
  card.append(button);
  document.body.append(card);
  const events: string[] = [];
  card.addEventListener("pointerleave", () => events.push("leave"));
  button.addEventListener("click", () => events.push("click"));
  let target: Element = card;
  document.elementFromPoint = () => target;
  try {
    await remoteMove();
    target = icon;
    for (const attr of ["disabled", "aria-disabled"]) {
      button.setAttribute(attr, "true");
      await remoteMove();
      await controlRemote(-1, { action: "pointer", phase: "tap" });
      assert.ok(card.hasAttribute("data-remote-hover"));
      assert.equal(button.hasAttribute("data-remote-hover"), false);
      assert.deepEqual(events, []);
      button.removeAttribute(attr);
    }
    await remoteMove();
    await controlRemote(-1, { action: "pointer", phase: "tap" });
    releaseRemote(-1);
    assert.deepEqual(events, ["click", "leave"]);
  } finally {
    releaseRemote(-1);
    card.remove();
    document.elementFromPoint = hit;
  }
});

test("a burst hits once per frame, a tap flushes the last move and scroll clears the WebGL tile", async () => {
  const hit = document.elementFromPoint;
  const box = document.createElement("div");
  box.style.overflowY = "auto";
  Object.defineProperties(box, { scrollHeight: { value: 500 }, clientHeight: { value: 100 } });
  const scene = document.createElement("button");
  scene.setAttribute("data-scene-home", "standard");
  box.append(scene);
  document.body.append(box);
  const points: number[] = [];
  document.elementFromPoint = (x) => {
    points.push(x);
    return scene;
  };
  const events: string[] = [];
  for (const name of ["pointermove", "click", "harbor:scene-scroll", "wheel"])
    scene.addEventListener(name, () => events.push(name));
  const move = () => controlRemote(-1, { action: "pointer", phase: "move", dx: 1, dy: 0 });
  try {
    await Promise.all([move(), move(), move()]);
    assert.equal(points.length, 0);
    await nextFrame();
    assert.deepEqual(points, [window.innerWidth / 2 + 6]);
    await move();
    await controlRemote(-1, { action: "pointer", phase: "tap" });
    assert.deepEqual(events, ["pointermove", "pointermove", "click"]);
    assert.equal(points.at(-1), window.innerWidth / 2 + 8);
    await controlRemote(-1, { action: "pointer", phase: "scroll", dy: 10 });
    await nextFrame();
    assert.deepEqual(events, ["pointermove", "pointermove", "click", "harbor:scene-scroll"]);
    assert.ok(scene.hasAttribute("data-remote-hover"));
    await move();
    releaseRemote(-1);
    await nextFrame();
    assert.equal(scene.hasAttribute("data-remote-hover"), false);
  } finally {
    releaseRemote(-1);
    box.remove();
    document.elementFromPoint = hit;
  }
});
