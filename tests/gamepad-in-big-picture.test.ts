import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";
import * as mapping from "../src/lib/gamepad/mapping.ts";
import * as dock from "../src/lib/player/docked-navigation.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

const settings = {
  controllerSupportEnabled: true,
  controllerBackgroundInput: false,
  controllerDeadzone: 0.3,
  controllerRepeatMs: 40,
  controllerInitialDelayMs: 0,
};

let dom: JSDOM;
let heard: string[];
beforeEach(() => {
  dom = new JSDOM("<main></main>", { url: "http://localhost/" });
  heard = [];
  dom.window.addEventListener("keydown", (event) =>
    heard.push(`key ${event.key}${event.repeat ? " held" : ""}`),
  );
});

/** Harbor's own way from a controller to a step, with the steps of the normal page written down. */
function controller(page: string) {
  const { window } = dom;
  window.document.body.innerHTML = page;
  const step = (way: string) => heard.push(`page ${way}`);
  const { document, KeyboardEvent, CustomEvent, Event } = window;
  const globals = { window, document, KeyboardEvent, CustomEvent, Event };
  const inject = hookHarness(
    "src/lib/remote/inject-host-nav.ts",
    "injectHostNav",
    { "@/lib/keyboard-navigation": { dispatchTvNav: step } },
    globals,
  );
  Object.assign(window, { __TAURI_INTERNALS__: {} });
  let says!: (event: object) => void;
  const hook = hookHarness(
    "src/lib/gamepad/use-gamepad.ts",
    "useGamepad",
    {
      "@tauri-apps/api/core": { invoke: async () => [] },
      "@tauri-apps/api/event": {
        listen: async (_name: string, hear: typeof says) => {
          says = hear;
          return () => {};
        },
      },
      "@/lib/remote/inject-host-nav": {
        injectHostNav: (...way: unknown[]) => inject.render(...way),
      },
      "@/lib/tauri-unlisten": { makeSafeTauriUnlisten: (off: unknown) => off },
      "@/lib/player/docked-navigation": dock,
      "@/lib/settings": { useSettings: () => ({ settings }) },
      "@/lib/view": { useView: () => ({ player: null }) },
      "@/lib/keyboard-navigation": { dispatchTvNav: step },
      "./capture": { isGamepadCaptured: () => false },
      "./store": { publishGamepads() {} },
      "./live": { resetLiveGamepad() {}, setLiveAxis() {}, setLiveButton() {} },
      "./web-source": { startWebGamepadSource: () => () => {} },
      "./mapping": mapping,
    },
    globals,
  );
  hook.render();
  return {
    tap(button: string) {
      says({ payload: { kind: "button", button, pressed: true } });
      says({ payload: { kind: "button", button, pressed: false } });
    },
    stick: (axis: string, value: number) => says({ payload: { kind: "axis", axis, value } }),
    unplug: () => hook.unmount(),
  };
}

const BIG_PICTURE = "<div data-bp-root><button>Breaking Bad</button></div>";

test("a controller moves the highlight of Big Picture, not the page behind it", () => {
  const pad = controller(BIG_PICTURE);
  for (const button of ["dup", "ddown", "dleft", "dright"]) pad.tap(button);
  pad.stick("ly", -1);
  pad.stick("ly", 0);
  pad.tap("start");
  pad.unplug();
  assert.deepEqual(heard, [
    "key ArrowUp",
    "key ArrowDown",
    "key ArrowLeft",
    "key ArrowRight",
    "key ArrowUp",
    "key Home",
  ]);
});

test("a held stick says that it is held, so that Big Picture can keep up", async () => {
  const pad = controller(BIG_PICTURE);
  pad.stick("ly", 1);
  await new Promise((done) => dom.window.setTimeout(done, 70));
  pad.unplug();
  assert.equal(heard[0], "key ArrowDown");
  assert.equal(heard[1], "key ArrowDown held");
});

test("outside Big Picture, and in a menu over it, the page takes the steps", () => {
  const pad = controller("<main></main>");
  pad.tap("dup");
  pad.unplug();
  const over = controller(`${BIG_PICTURE}<div data-harbor-context-layer></div>`);
  over.tap("ddown");
  over.unplug();
  assert.deepEqual(heard, ["page up", "page down"]);
});
