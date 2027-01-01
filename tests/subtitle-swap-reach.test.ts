import assert from "node:assert/strict";
import test from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import { JSDOM } from "jsdom";

test("a swap reaches this computer only for an addon that runs on it", async (t) => {
  const dom = new JSDOM("", { url: "http://localhost" });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: dom.window });
  t.after(() => {
    dom.window.close();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const asked: Array<[string, boolean]> = [];
  mockIPC((command, payload) => {
    if (command !== "harbor_fetch") return undefined;
    const { args } = payload as { args: { url: string; allowLocalNetwork?: boolean } };
    asked.push([args.url, args.allowLocalNetwork === true]);
    throw new Error("only the request matters here");
  });
  const { resolveSwapCues } = await import("../src/lib/subtitles/autosync/opensubtitles.ts");
  const os = { apiKey: "", userAgent: "Harbor-Test" };
  const own = "http://127.0.0.1:7000/a.srt";
  const home = "http://media.local:7000/a.srt";
  const outside = "https://subs.example.com/a.srt";
  await resolveSwapCues({ url: own, localTrusted: true }, os);
  await resolveSwapCues({ url: home, homeNetwork: true }, os);
  await resolveSwapCues({ url: outside }, os);
  assert.deepEqual(asked, [
    [own, true],
    [home, false],
    [outside, false],
  ]);
});
