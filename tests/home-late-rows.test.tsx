import assert from "node:assert/strict";
import test from "node:test";
import type { ComponentType, ReactNode } from "react";
import { later, settle } from "./helpers/window-keys.tsx";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { signedIn, url } from "./helpers/addon-accounts";

/** Rows are drawn when they come near: here all of them are. */
class Near {
  constructor(private tell: (seen: object[]) => void) {}
  observe(target: Element) {
    queueMicrotask(() => this.tell([{ target, isIntersecting: true }]));
  }
  unobserve() {}
  disconnect() {}
}
const { MutationObserver } = window as unknown as typeof globalThis;
Object.assign(globalThis, { IntersectionObserver: Near, MutationObserver });

const { Home } = await import("@/views/home");
const around: ComponentType<{ children: ReactNode }>[] = [
  (await import("@/lib/onboarding")).OnboardingProvider,
  (await import("@/lib/publicmetadb/provider")).PublicMetaDbProvider,
  (await import("@/lib/rankings")).RankingsProvider,
  (await import("@/lib/media-favorites")).MediaFavoritesProvider,
  (await import("@/lib/local-watchlist")).LocalWatchlistProvider,
  (await import("@/lib/context-menu")).ContextMenuProvider,
  (await import("@/lib/top-rank-modal")).TopRankModalProvider,
];

const films = (row: string) =>
  Response.json({
    metas: Array.from({ length: 12 }, (_, i) => ({ id: `tt${row}${i}`, type: "movie", name: "" })),
  });
const ADDONS = ["one", "two", "three"];
const addon = (id: string) => ({
  id,
  name: id,
  types: ["movie"],
  resources: ["catalog"],
  catalogs: [{ type: "movie", id, name: `Row ${id}` }],
});

let homes = 0;

/** Home for somebody with three add-ons; `asleep` says which list is not answered. */
async function home(
  t: test.TestContext,
  asleep: (list: string) => boolean,
  { settings = {}, addons = ADDONS } = {},
) {
  const family = { asleep, asked: [] as string[] };
  // Rows are kept by their address: nobody gets those of the test before.
  homes += 1;
  const view = await openHarbor(
    around.reduceRight<ReactNode>((inner, Around) => <Around>{inner}</Around>, <Home active />),
    () => {
      signedIn().list = addons.map((id) => ({
        transportUrl: url(`${id}-${homes}`),
        manifest: addon(id),
      })) as never;
      for (const place of ["harbor.settings", "harbor.settings.shared"])
        localStorage.setItem(place, JSON.stringify(settings));
      const others = globalThis.fetch;
      globalThis.fetch = (async (input: string, init?: RequestInit) => {
        const [, list] = /\/catalog\/(.+)\.json$/.exec(String(input)) ?? [];
        if (!list) return others(input, init);
        family.asked.push(list);
        return family.asleep(list) ? new Response("", { status: 503 }) : films(list);
      }) as typeof fetch;
    },
  );
  t.after(view.unmount);
  await settle(600);
  return Object.assign(family, {
    unmount: view.unmount,
    /** The rows on the page, from top to bottom. */
    rows: () =>
      [...document.querySelectorAll("h2, h3")]
        .map((heading) => heading.textContent!.replace(/^Top 10 |See all$/g, ""))
        .filter((name) => /^(Row|Horror|Romance|Adventure)/.test(name)),
  });
}

const WHOLE = ["Horror", "Romance", "Adventure", "Row one", "Row two", "Row three"];
const without = (missing: string) => WHOLE.filter((row) => row !== missing);
const ONLY_ADDONS = { homeMode: "classic" };

test("the row of an add-on that slept at the start takes its place later", async (t) => {
  const page = await home(t, (list) => list === "movie/two");
  assert.deepEqual(page.rows(), without("Row two"));
  page.asleep = () => false;
  page.asked.length = 0;
  await later(65);
  assert.deepEqual(page.rows(), WHOLE);
  assert.deepEqual(page.asked, ["movie/two"]);
});

test("so does a row that Harbor makes itself", async (t) => {
  const page = await home(t, (list) => list === "movie/top/genre=Romance");
  assert.deepEqual(page.rows(), without("Romance"));
  page.asleep = () => false;
  await later(65);
  assert.deepEqual(page.rows(), WHOLE);
});

test("and a row of a Home that has nothing but add-ons", async (t) => {
  const page = await home(t, (list) => list === "movie/one", { settings: ONLY_ADDONS });
  assert.deepEqual(page.rows(), ["Row two", "Row three"]);
  page.asleep = () => false;
  await later(65);
  assert.deepEqual(page.rows(), ["Row one", "Row two", "Row three"]);
});

test("what somebody has scrolled in stays when another row comes later", async (t) => {
  const page = await home(t, (list) => list === "movie/two");
  const strip = [...document.querySelectorAll("[data-row-near]")]
    .find((row) => row.textContent!.includes("Row three"))!
    .querySelector("[data-row-poster-cards]")!;
  // Only a strip that has a width can be scrolled to its end.
  Object.defineProperty(strip, "clientWidth", { value: 1_000, configurable: true });
  strip.dispatchEvent(new window.Event("scroll"));
  await settle(200);
  Reflect.deleteProperty(strip, "clientWidth");
  assert.equal(strip.children.length, 24);
  page.asleep = () => false;
  await later(65);
  assert.deepEqual(page.rows(), WHOLE);
  assert.equal(strip.children.length, 24);
});

test("what is on Home stays in its place when it does not answer later", async (t) => {
  const page = await home(t, (list) => ["movie/top/genre=Romance", "movie/one"].includes(list));
  page.asleep = (list) => list !== "movie/one";
  await later(65);
  assert.deepEqual(page.rows(), without("Romance"));
});

test("the rows of Harbor are back within seconds when all of them slept", async (t) => {
  const page = await home(t, (list) => list.includes("top"));
  assert.deepEqual(page.rows(), ["Row one", "Row two", "Row three"]);
  page.asleep = () => false;
  await later(12);
  assert.deepEqual(page.rows(), WHOLE);
});

const empty: [string, Parameters<typeof home>[2], string[]][] = [
  ["a Home", {}, WHOLE],
  ["a Home without add-ons", { addons: [] }, WHOLE.slice(0, 3)],
  ["a Home that has nothing but add-ons", { settings: ONLY_ADDONS }, WHOLE.slice(3)],
];
for (const [which, who, rows] of empty)
  test(`${which} that got no answer at all fills itself later`, async (t) => {
    const page = await home(t, () => true, who);
    await later(30);
    assert.deepEqual(page.rows(), []);
    page.asleep = () => false;
    await later(65);
    assert.deepEqual(page.rows(), rows);
  });

const whole: [string, object, string[]][] = [
  ["a whole Home", {}, WHOLE],
  ["one without the lists of Harbor", { addonOnlyMetadata: true }, WHOLE.slice(3)],
];
for (const [which, settings, rows] of whole)
  test(`${which} asks for nothing more`, async (t) => {
    const page = await home(t, () => false, { settings });
    assert.deepEqual(page.rows(), rows);
    page.asked.length = 0;
    await later(1_800, 10);
    assert.deepEqual(page.asked, []);
  });

test("a Home that never gets an answer stops asking", async (t) => {
  const page = await home(t, () => true);
  await later(3_600, 5);
  assert.equal(page.asked.filter((list) => list === "movie/one").length, 5);
  page.asked.length = 0;
  await later(3_600, 10);
  assert.deepEqual(page.asked, []);
});

test("an add-on that never answers is asked three more times", async (t) => {
  const page = await home(t, (list) => list === "movie/two");
  page.asked.length = 0;
  await later(3_600, 10);
  assert.equal(page.asked.filter((list) => list === "movie/two").length, 3);
});

test("a Home that was closed asks for nothing more", async (t) => {
  const page = await home(t, (list) => list === "movie/two");
  await page.unmount();
  page.asked.length = 0;
  await later(120);
  assert.deepEqual(page.asked, []);
});
