import assert from "node:assert/strict";
import test from "node:test";
import { act } from "./helpers/picker-dom.tsx";
import { later, settle } from "./helpers/window-keys.tsx";

import { openHarbor } from "./helpers/harbor-page.tsx";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

globalThis.MutationObserver ??= window.MutationObserver;

const { AnnouncementGlobal } = await import("@/components/announcement-global");
const { useView } = await import("@/lib/view");
const docked = await import("@/lib/player/docked-navigation");
// Only the installed Harbor updates itself, and that is asked once, when the updater is loaded.
Object.assign(window, { __TAURI_INTERNALS__: { invoke: async () => null } });
await import("@/lib/updater/in-app-updates");
Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
const { UpdateRoot } = await import("@/components/update/update-root");
const { closeUpdatePanel, openUpdatePanel } = await import("@/lib/updater/use-update");

const news = { id: "news-1", active: true, global: true, title: "Something new", body: [] };
globalThis.fetch = async (address) => {
  if (!String(address).endsWith("/announcements.json")) throw new TypeError("Failed to fetch");
  return Response.json(news);
};

let view: ReturnType<typeof useView>;
function Watch() {
  view = useView();
  return null;
}
const film = { url: "https://films.example/1.mp4", meta: { id: "tt1", type: "movie", name: "A" } };
// The next episode comes through the list of sources: for some seconds there is no film at all.
const lookForTheNext = () =>
  act(() =>
    view.openPicker(film.meta as never, { season: 1, episode: 2 } as never, { autoPlay: true }),
  );
const says = (words: string) => document.body.textContent!.includes(words);

test("a card about an update waits until the film is over", async () => {
  const page = await openHarbor(
    <>
      <Watch />
      <UpdateRoot />
    </>,
    () => localStorage.clear(),
  );
  const card = () => document.body.querySelectorAll(".fixed").length;
  try {
    await settle();
    assert.equal(card(), 0);
    await act(() => view.openPlayer(film as never));
    await act(() => openUpdatePanel());
    assert.equal(card(), 0, "over the film");
    await lookForTheNext();
    await settle();
    assert.equal(card(), 0, "between two episodes");
    await act(() => view.openPlayer(film as never));
    await act(() => view.setView("home"));
    await settle();
    assert.equal(card(), 1, "after it");
  } finally {
    await act(() => closeUpdatePanel());
    await page.unmount();
  }
});

test("an announcement that arrives late waits until the film is over", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = await openHarbor(
    <>
      <Watch />
      <AnnouncementGlobal />
    </>,
    () => localStorage.clear(),
  );
  try {
    await act(() => view.openPlayer(film as never));
    await settle();
    await later(1);
    assert.ok(!says(news.title), "over the film");
    await lookForTheNext();
    await settle();
    assert.ok(!says(news.title), "between two episodes");
    await act(() => view.openPlayer(film as never));
    await act(() => view.setView("home"));
    await settle();
    assert.ok(says(news.title), "after it");
  } finally {
    await page.unmount();
  }
});

test("the question about settings of another device waits until the film is over", async () => {
  let on: { player: object | null; picker: object | null } = { player: {}, picker: null };
  const { SyncCopyOffer } = evaluateModule(
    "src/components/sync-copy-offer.tsx",
    quietImports({
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/lib/player/docked-navigation": docked,
      "@/lib/settings-sync/copy-platform": { shouldOfferCopy: () => true },
      "@/lib/settings-sync/platform": { syncPlatform: () => "desktop" },
      "@/lib/settings-sync/use-sync-tools": {
        PLATFORM_NAMES: {},
        useSyncTools: () => ({ enabled: true, status: { phase: "idle", queued: 0 }, sources: [] }),
      },
      "@/lib/view": { useView: () => on },
      "@/views/settings/kit": { SettingsModal: ({ open }) => (open ? <i /> : null) },
    }),
  );
  await withDomPage(async ({ document, render }) => {
    await render(<SyncCopyOffer />);
    assert.equal(document.querySelectorAll("i").length, 0, "over the film");
    on = { player: null, picker: {} };
    await render(<SyncCopyOffer />);
    assert.equal(document.querySelectorAll("i").length, 0, "between two episodes");
    on = { player: null, picker: null };
    await render(<SyncCopyOffer />);
    assert.equal(document.querySelectorAll("i").length, 1, "after it");
  });
});
