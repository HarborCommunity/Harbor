import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import { evaluateModule } from "./helpers/module-dom.ts";
import { turns } from "./helpers/flaky-service.ts";

// Somebody opens a link or a video file, and that starts Harbor. What was opened is there before
// the page is, so the page asks for it once.

const FILM = "C:\\Films\\Rec.mkv";
let started: { file: string | null; links: string[] };
let heard: Map<string, (event: { payload: unknown }) => void>;

function native(command: string, sent: { event: string; handler: never }) {
  if (command === "plugin:event|listen") return void heard.set(sent.event, sent.handler);
  if (command === "plugin:deep-link|get_current") return started.links;
  if (command !== "harbor_take_pending_file") return null;
  const { file } = started;
  started.file = null;
  return file;
}
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (command: string, sent: never) => native(command, sent),
    transformCallback: (callback: unknown) => callback,
    unregisterCallback() {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
});
const deepLink = await import("../src/lib/deep-link.ts");

/** Harbor, opened with `file` or `links`. */
async function harbor(t: test.TestContext, opened: Partial<typeof started>) {
  started = { file: null, links: [], ...opened };
  heard = new Map();
  localStorage.clear();
  const did: unknown[] = [];
  const says = (name: string) => (what: unknown) => void did.push([name, what]);
  const view = {
    setView: says("page"),
    openMeta: ({ id }: { id: string }) => says("title")(id),
    openPlayer: ({ url, title }: { url: string; title: string }) => says(title)(url),
    openList: says("list"),
    openPerson: says("person"),
    openManga: says("manga"),
    openEBook: says("ebook"),
  };
  const { useOpenedLinks } = evaluateModule("src/lib/use-opened-links.ts", {
    "@/lib/view": { useView: () => view },
    "@/lib/deep-link": deepLink,
    "@/lib/theme-auth": { currentAuthor: () => null },
    "@/lib/social/open-profile": { requestEditProfile() {} },
  });
  const page = await renderElement(createElement(() => (useOpenedLinks(), null)));
  t.after(page.unmount);
  await act(turns);
  return { did, close: page.unmount };
}

test("a video file that starts Harbor is played", async (t) => {
  const { did } = await harbor(t, { file: FILM });
  assert.deepEqual(did, [["Rec", FILM]]);
});

test("links that start Harbor open their page", async (t) => {
  const { did } = await harbor(t, {
    links: ["harbor://detail/movie/tt1", "harbor://detail/person/7"],
  });
  assert.deepEqual(did, [
    ["title", "tt1"],
    ["person", 7],
  ]);
});

test("a file that is opened while Harbor runs is played once", async (t) => {
  const { did } = await harbor(t, {});
  assert.deepEqual(did, []);
  await act(() => heard.get("harbor:open-file")!({ payload: FILM }));
  assert.deepEqual(did, [["Rec", FILM]]);
});

test("a page that is gone opens nothing", async (t) => {
  const { did, close } = await harbor(t, {});
  await close();
  deepLink.emitOpenLocalFile(FILM);
  assert.deepEqual(did, []);
});
