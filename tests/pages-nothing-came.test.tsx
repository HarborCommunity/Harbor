import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";
import { act } from "./helpers/picker-dom.tsx";
import { later, settle } from "./helpers/window-keys.tsx";

// The outside world as a test wants it: Cinemeta's lists come, or no server can be reached.
let connected = false;
let background = true;
let asked = 0;
let askedTmdb = 0;
let tmdb = false;
let answers: Promise<void> | null = null;
const film = (at: number) => ({
  id: `tt${1000 + at}`,
  type: "movie",
  name: `Film ${at}`,
  poster: `https://pictures.test/${at}.jpg`,
  releaseInfo: "2001",
  genres: ["Animation", "Family"],
  ...(background && { background: `https://pictures.test/wide-${at}.jpg` }),
});
globalThis.fetch = async (address) => {
  const url = String(address);
  if (answers) await answers;
  if (url.includes("api.themoviedb.org")) {
    askedTmdb += 1;
    if (tmdb)
      return Response.json({
        results: Array.from({ length: 20 }, (_, at) => ({
          id: 1000 + at,
          title: `Film ${at}`,
          release_date: "2001-01-01",
          poster_path: `/${at}.jpg`,
        })),
      });
  }
  if (!connected || !url.includes("/catalog/")) {
    if (url.includes("/catalog/")) asked += 1;
    throw new TypeError("Failed to fetch");
  }
  asked += 1;
  return Response.json({ metas: Array.from({ length: 20 }, (_, at) => film(at)) });
};
Object.assign(globalThis, { __APP_VERSION__: "0.0.0", self: window });

// Rows are drawn when they come near: here all that are shown are.
class Near {
  constructor(private tell: (seen: object[]) => void) {}
  observe(target: Element) {
    if (!target.closest(".hidden"))
      queueMicrotask(() => this.tell([{ target, isIntersecting: true }]));
  }
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { IntersectionObserver: Near });

const { createRoot } = await import("react-dom/client");
const { inApp } = await import("./helpers/in-app.tsx");
const around = [
  (await import("@/lib/onboarding")).OnboardingProvider,
  (await import("@/lib/publicmetadb/provider")).PublicMetaDbProvider,
  (await import("@/lib/rankings")).RankingsProvider,
  (await import("@/lib/media-favorites")).MediaFavoritesProvider,
  (await import("@/lib/local-watchlist")).LocalWatchlistProvider,
  (await import("@/lib/context-menu")).ContextMenuProvider,
  (await import("@/lib/top-rank-modal")).TopRankModalProvider,
];
const { Movies } = await import("@/views/movies");
const { Discover } = await import("@/views/discover");
const { Kids } = await import("@/views/kids");

const loading = () => document.querySelectorAll("main .animate-pulse").length;
const said = () => document.querySelector('main [role="alert"]')?.textContent ?? "";
const again = () => document.querySelector<HTMLButtonElement>('main [role="alert"] button');
const films = () => /Film \d/.test(document.querySelector("main")?.innerHTML ?? "");
const until = async (there: () => boolean) => {
  for (let i = 0; i < 60 && !there(); i += 1) await settle();
  return there();
};

async function open(t: TestContext, page: ReactNode, online: boolean, settings = {}) {
  connected = online;
  localStorage.clear();
  for (const place of ["harbor.settings", "harbor.settings.shared"])
    localStorage.setItem(place, JSON.stringify(settings));
  const root = createRoot(document.getElementById("root")!);
  t.after(() => act(() => root.unmount()));
  await act(() =>
    root.render(inApp(around.reduceRight((inner, Around) => <Around>{inner}</Around>, page))),
  );
}

const PAGES = [
  ["Movies", <Movies key="movies" active />],
  ["Discover", <Discover key="discover" active />],
  ["Kids", <Kids key="kids" active />],
] as const;

for (const [name, page] of PAGES)
  test(`${name} blames no server when only add-ons may be asked`, async (t) => {
    const before = asked;
    await open(t, page, true, { addonOnlyMetadata: true });
    assert.equal(await until(() => loading() === 0), true);
    assert.equal(asked, before);
    assert.equal(again() === null, true);
  });

for (const [name, page] of PAGES) {
  test(`${name} says that nothing came, and tries again when asked`, async (t) => {
    await open(t, page, false);
    assert.equal(await until(() => again() !== null), true);
    assert.match(said(), /Couldn't load/);
    assert.equal(loading(), 0);

    const before = asked;
    connected = true;
    await act(() => again()!.click());
    assert.equal(await until(() => again() === null && loading() === 0 && films()), true);
    assert.equal(asked > before, true);
  });

  test(`${name} fills up by itself when the PC is back online`, async (t) => {
    await open(t, page, false);
    assert.equal(await until(() => again() !== null), true);

    connected = true;
    await act(() => void window.dispatchEvent(new window.Event("online")));
    assert.equal(await until(() => again() === null && loading() === 0 && films()), true);
  });

  test(`${name} has no message while its titles are there`, async (t) => {
    await open(t, page, true);
    assert.equal(await until(() => loading() === 0 && films()), true);
    assert.equal(again() === null, true);
  });
}

for (const [name, page] of PAGES)
  test(`${name} says that nothing came to somebody with an own TMDB key`, async (t) => {
    const before = askedTmdb;
    await open(t, page, false, { tmdbKey: "made-up-key" });
    assert.equal(await until(() => again() !== null), true);
    assert.match(said(), /Couldn't load/);
    assert.equal(askedTmdb > before, true);
  });

for (const [name, page] of PAGES)
  test(`${name} shows that it loads until the servers have answered`, async (t) => {
    let answer = () => {};
    const hold = () => void (answers = new Promise((done) => void (answer = done)));
    t.after(() => (answer(), void (answers = null)));
    const waits = async () => {
      for (let i = 0; i < 5; i += 1) await settle();
      assert.equal(again() === null, true);
      assert.equal(loading() > 0, true);
    };
    hold();
    await open(t, page, false);
    await waits();

    answer();
    assert.equal(await until(() => again() !== null), true);
    hold();
    await act(() => again()!.click());
    await waits();
  });

test("Movies of TMDB without a picture for the top loads no longer than its rows", async (t) => {
  tmdb = true;
  t.after(() => void (tmdb = false));
  await open(t, <Movies active />, false, { tmdbKey: "made-up-key" });
  assert.equal(await until(() => loading() === 0 && films()), true);
  assert.equal(again() === null, true);
});

test("Movies takes the titles of Cinemeta when TMDB cannot be reached", async (t) => {
  await open(t, <Movies active />, true, { tmdbKey: "made-up-key" });
  assert.equal(await until(() => loading() === 0 && films()), true);
  assert.equal(again() === null, true);
});

test("Movies without one wide picture shows its rows, and no box that loads for ever", async (t) => {
  background = false;
  t.after(() => void (background = true));
  await open(t, <Movies active />, true);
  const rows = () => document.querySelector("main")!.textContent!.includes("Top Movies");
  assert.equal(await until(() => loading() === 0 && rows()), true);
  assert.equal(again() === null, true);
});

test("a row of Discover that nobody sends does not stay as empty boxes", async (t) => {
  const rows = () =>
    document.querySelectorAll(
      '[data-scroll-anchor^="discover:"]:not([data-scroll-anchor*="special:"], .hidden)',
    );
  await open(t, <Discover active />, false);
  assert.equal(rows().length > 0, true);
  await later(40);
  assert.equal(rows().length, 0);

  connected = true;
  await act(() => again()!.click());
  assert.equal(await until(() => rows().length > 0 && films()), true);
});
