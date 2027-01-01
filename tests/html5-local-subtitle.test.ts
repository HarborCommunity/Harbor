import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import { mockConvertFileSrc, mockIPC } from "@tauri-apps/api/mocks";
import { JSDOM } from "jsdom";
import { groupByLang } from "../src/components/player/subtitle-menu/utils";
import type { TrackInfo } from "../src/lib/player/bridge";

function openPage(t: TestContext) {
  const dom = new JSDOM("<div id='player'></div>", { pretendToBeVisual: true });
  t.mock.method(dom.window.HTMLMediaElement.prototype, "pause", () => {});
  t.mock.method(dom.window.HTMLMediaElement.prototype, "load", () => {});
  const globals = {
    window: dom.window,
    self: dom.window,
    document: dom.window.document,
    HTMLMediaElement: dom.window.HTMLMediaElement,
  };
  const previous = Object.keys(globals).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  t.after(() => {
    dom.window.close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  return dom;
}

async function openPlayer(dom: JSDOM) {
  const css = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@/harbor-cursor.css?inline") {
        return { url: "data:text/javascript,export%20default%20%27%27", shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  const { createHtml5Bridge } = await import("../src/lib/player/html5/bridge").finally(() =>
    css.deregister(),
  );
  const bridge = createHtml5Bridge();
  bridge.attach(dom.window.document.getElementById("player")!);
  const shown = { tracks: [] as TrackInfo[] };
  const unsubscribe = bridge.subscribe((snap) => {
    shown.tracks = snap.subtitleTracks;
  });
  return { bridge, shown, unsubscribe };
}

test("HTML5 reads a Windows subtitle path through the file API and selects its cues", async (t) => {
  const dom = openPage(t);

  const path = "C:\\Media\\字幕\\Movie.ara.srt";
  const text = "مرحبًا";
  const bytes = new TextEncoder().encode(`1\r\n00:00:01,250 --> 00:00:03,000\r\n${text}\r\n`);
  const commands: Array<[string, string]> = [];
  mockIPC((command, args) => {
    const { path: requestedPath } = args as { path: string };
    commands.push([command, requestedPath]);
    if (command === "plugin:fs|stat") return { isFile: true, size: bytes.length };
    assert.equal(command, "plugin:fs|read_file");
    return bytes;
  });
  mockConvertFileSrc("windows");
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Local subtitle loading used network fetch");
  });

  const { bridge, shown, unsubscribe } = await openPlayer(dom);
  try {
    assert.equal(await bridge.addSubtitle(path, "ar", "Arabic", true, { imported: true }), true);
    const [track] = shown.tracks;
    assert.equal(track.imported, true);
    assert.equal(track.lang, "ar");
    assert.equal(groupByLang([track])[0]?.langDisplay, "Unknown");
    assert.deepEqual(bridge.getSelectedTrackCues?.(), [{ start: 1.25, end: 3, text }]);
    assert.equal(bridge.getSelectedTrackUrl?.(), path);
    assert.deepEqual(commands, [
      ["plugin:fs|stat", path],
      ["plugin:fs|read_file", path],
    ]);
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    unsubscribe();
    bridge.destroy();
  }
});

test("HTML5 lists a stream's own subtitles from a home addon and no other home address", async (t) => {
  const dom = openPage(t);
  const { bridge, shown, unsubscribe } = await openPlayer(dom);
  try {
    void bridge.load({
      url: "https://media.test/a.mp4",
      subtitles: [
        { url: "http://media.local:7000/a.srt", lang: "en", homeNetwork: true },
        { url: "http://media.local:7000/other.srt", lang: "en" },
        { url: "https://subs.example.com/b.srt", lang: "en" },
      ],
    });
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
    assert.deepEqual(
      shown.tracks.map((track) => [track.originalUrl, track.providerDerived, track.localTrusted]),
      [
        ["http://media.local:7000/a.srt", false, false],
        ["https://subs.example.com/b.srt", true, false],
      ],
    );
  } finally {
    unsubscribe();
    bridge.destroy();
  }
});
