import assert from "node:assert/strict";
import test from "node:test";
import { createElement, useState } from "react";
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
Object.assign(globalThis, { sessionStorage: window.sessionStorage });
const deepLink = await import("../src/lib/deep-link.ts");
const linkRules = await import("../src/lib/link-refusal.ts");
const bigPictureLinks = await import("../src/lib/big-picture-links.ts");

/** Harbor, opened with `file` or `links`; `asks` when it first asks who is watching. */
async function harbor(
  t: test.TestContext,
  opened: Partial<typeof started>,
  asks = false,
  where = { kid: false, coveredOnTv: false },
) {
  started = { file: null, links: [], ...opened };
  heard = new Map();
  localStorage.clear();
  sessionStorage.clear();
  const did: unknown[] = [];
  const said: string[] = [];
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
  let pickerOpen = asks;
  const { useOpenedLinks } = evaluateModule("src/lib/use-opened-links.ts", {
    "@/lib/view": { useView: () => view },
    "@/lib/profiles": { useProfiles: () => ({ pickerOpen }) },
    "@/lib/deep-link": deepLink,
    "@/lib/link-refusal": linkRules,
    "@/lib/big-picture-links": bigPictureLinks,
    "@/lib/i18n": { useT: () => (text: string) => text },
    "@/components/lists/list-toast": { emitListToast: (text: string) => said.push(text) },
    "@/lib/theme-auth": { currentAuthor: () => null },
    "@/lib/social/open-profile": { requestEditProfile() {} },
  });
  let draw!: (load: number) => void;
  const Shell = (_: { drawn: number }) => (useOpenedLinks(where), null);
  function Page() {
    const [drawn, setDrawn] = useState(0);
    draw = setDrawn;
    // A whole number is the page loaded again.
    return createElement(Shell, { key: Math.floor(drawn), drawn });
  }
  const page = await renderElement(createElement(Page));
  t.after(page.unmount);
  await act(turns);
  const again = async (drawn: number) => {
    await act(() => draw(drawn));
    await act(turns);
  };
  return {
    did,
    said,
    close: page.unmount,
    reload: () => again(1),
    /** Somebody says who is watching. */
    choose: (kid = false) => ((pickerOpen = false), (where = { ...where, kid }), again(0.1)),
    /** Harbor asks once more while it runs. */
    askAgain: () => ((pickerOpen = true), again(0.2)),
  };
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

test("what starts Harbor waits until somebody has said who is watching", async (t) => {
  const page = await harbor(t, { file: FILM, links: ["harbor://detail/movie/tt1"] }, true);
  assert.deepEqual(page.did, []);
  await page.choose();
  const opened = [
    ["Rec", FILM],
    ["title", "tt1"],
  ];
  assert.deepEqual(page.did, opened);
  await page.askAgain();
  await act(() => heard.get("harbor:open-file")!({ payload: FILM }));
  assert.deepEqual(page.did, [...opened, ["Rec", FILM]]);
});

test("a link does not open again when the page is loaded again", async (t) => {
  const page = await harbor(t, {});
  started.links = ["harbor://detail/movie/tt1"];
  await page.reload();
  assert.deepEqual(page.did, []);
});

test("a link that started Harbor does not open for a child who is chosen then", async (t) => {
  const page = await harbor(t, { links: ["harbor://detail/movie/tt1"] }, true);
  assert.deepEqual(page.said, []);
  await page.choose(true);
  assert.deepEqual(page.did, []);
  assert.deepEqual(page.said, ["Ask a grown-up to switch profiles."]);
});

test("a refused Install link does not wait on the add-ons page", async (t) => {
  const link = "harbor://addon.example/manifest.json";
  const page = await harbor(t, { links: [link] }, false, { kid: false, coveredOnTv: true });
  assert.deepEqual(page.did, []);
  assert.deepEqual(page.said, ["Open this link on your phone or computer."]);
  assert.equal(deepLink.consumePendingDeepLink(), null);
  await page.close();

  const other = await harbor(t, { links: [link] });
  assert.deepEqual(other.did, [["page", "addons"]]);
  assert.equal(deepLink.consumePendingDeepLink(), link);
});

test("a title that Big Picture opens itself does not open under it as well", async (t) => {
  const { did } = await harbor(t, {});
  const release = bigPictureLinks.takeTitleLinks();
  deepLink.emitDeepLinkOpen({ type: "movie", id: "tt1" });
  assert.deepEqual(did, []);
  release();
  deepLink.emitDeepLinkOpen({ type: "movie", id: "tt1" });
  assert.deepEqual(did, [["title", "tt1"]]);
});
