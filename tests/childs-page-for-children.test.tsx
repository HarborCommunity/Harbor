import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import { settle } from "./helpers/window-keys.tsx";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { wholePage } from "./helpers/whole-page.tsx";

// On the page of a title a child sees what else there is. TMDB makes those lists for everybody.

const { KidsDetailView } = await import("@/views/kids-detail");
const { CollectionView } = await import("@/views/collection");
const { useEndScreen } = await import("@/views/player/hooks/use-end-screen");

const ENDING = {
  src: {
    url: "https://films.example/1",
    meta: { id: "tmdb:movie:9", type: "movie", name: "Paddington" },
  },
  snap: { durationSec: 5_400, status: "playing" },
  enabled: true,
  leadSec: -1,
  countdownSec: 0,
  onZero: "close",
  tmdbKey: "made-up",
  isLive: false,
  hideWatched: false,
  allowLastAired: false,
  onPlay: () => {},
  onClose: () => {},
} as unknown as Parameters<typeof useEndScreen>[0];
/** What the player offers when a film ends. */
const AfterTheFilm = () => (
  <main>
    {useEndScreen(ENDING)
      .items.map(({ name }) => name)
      .join()}
  </main>
);

const FAMILY = 10751;
const KIDS = 10762;
const HORROR = 27;
const day = "2014-11-20";
const film = (id: number, title: string, genre_ids?: number[], more = {}) => ({
  id,
  title,
  name: title,
  genre_ids,
  release_date: day,
  first_air_date: day,
  ...more,
});
const LIST = [
  film(1, "Peter Rabbit", [FAMILY, 35]),
  film(2, "Bluey", [16, KIDS]),
  film(3, "BEEF", [35, 18]),
  film(4, "Penny Dreadful"),
  film(5, "A dark house", [FAMILY, HORROR]),
  film(6, "For grown-ups only", [FAMILY], { adult: true }),
  film(7, "Not out yet", [FAMILY], { release_date: "2099-01-01", first_air_date: "2099-01-01" }),
];
const FOR_CHILDREN = ["Peter Rabbit", "Bluey"];

/** Title 9 has titles like it, and title 10 a collection. */
function tmdb(path: string) {
  const collection = { id: 5, name: "Paddington Collection" };
  if (path.includes("/collection/")) return { ...collection, parts: LIST };
  if (path.endsWith("/10")) return { ...film(10, "Paddington"), belongs_to_collection: collection };
  const [first, ...rest] = LIST;
  return {
    ...film(9, "Paddington"),
    recommendations: { results: rest },
    similar: { results: [first] },
  };
}

/** What stands on `page`, for a child or for its parent. */
async function shown(t: test.TestContext, page: ReactNode, isChild: boolean) {
  const view = await openHarbor(wholePage(page), () => {
    localStorage.clear();
    const kid = { age: 7, curfewMinutes: null, parentPinHash: null };
    const profiles = [
      { id: "parent", name: "Parent", isPrimary: true },
      { id: "child", name: "Child", isPrimary: false, kid },
    ];
    const activeId = isChild ? "child" : "parent";
    localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId, profiles }));
    const settings = JSON.stringify({ tmdbKey: "made-up", profilePromptInterval: "never" });
    localStorage.setItem("harbor.settings.shared", settings);
    globalThis.fetch = (async (input: string) => {
      const { hostname, pathname } = new URL(String(input), "http://localhost");
      return Response.json(hostname === "api.themoviedb.org" ? tmdb(pathname) : {});
    }) as typeof fetch;
  });
  t.after(view.unmount);
  await settle(1_000);
  const text = document.body.textContent!;
  return LIST.map(({ title }) => title).filter((title) => text.includes(title));
}

for (const type of ["movie", "series"] as const)
  test(`beside a ${type} a child sees only what is made for children`, async (t) => {
    const meta = { id: `tmdb:${type === "movie" ? "movie" : "tv"}:9`, type, name: "Paddington" };
    assert.deepEqual(await shown(t, <KidsDetailView meta={meta} />, true), FOR_CHILDREN);
  });

test("in the row of its collection as well", async (t) => {
  const meta = { id: "tmdb:movie:10", type: "movie", name: "Paddington" } as const;
  assert.deepEqual(await shown(t, <KidsDetailView meta={meta} />, true), FOR_CHILDREN);
});

test("and on the page of a collection", async (t) => {
  assert.deepEqual(await shown(t, <CollectionView collectionId={5} />, true), FOR_CHILDREN);
});

test("a grown-up sees the whole collection", async (t) => {
  const all = LIST.map(({ title }) => title);
  assert.deepEqual(await shown(t, <CollectionView collectionId={5} />, false), all);
});

test("a list that names its genres in words is looked through as well", async () => {
  const { nextForChildren } = await import("@/views/kids/kids-filter");
  const titled = (name: string, genres?: string[]) =>
    ({ id: name, type: "movie", name, genres }) as const;
  const list = [
    titled("Paddington", ["Comedy", "Family"]),
    titled("Halloween", ["Horror"]),
    titled("Nobody knows"),
  ];
  assert.deepEqual(
    nextForChildren(list).map(({ name }) => name),
    ["Paddington"],
  );
});

test("when a film ends a child is offered only what is made for children", async (t) => {
  assert.deepEqual(await shown(t, <AfterTheFilm />, true), FOR_CHILDREN);
});

test("and a grown-up everything", async (t) => {
  const all = LIST.map(({ title }) => title);
  assert.deepEqual(await shown(t, <AfterTheFilm />, false), all);
});

test("LEGO brings what is made for children, not everything that has the word", async (t) => {
  const { KIDS_FRANCHISES, franchiseFetcher } = await import("@/views/kids/kids-franchises");
  const before = globalThis.fetch;
  t.after(() => (globalThis.fetch = before));
  const found = [
    film(11, "The Lego Movie", [16, FAMILY]),
    film(12, "Bricks and murder", [18, 80]),
    film(13, "A documentary about bricks", [99]),
    film(14, "The haunted brick", [16, HORROR]),
    film(15, "Bricks for grown-ups", [16], { rated: "R" }),
  ];
  /** Answers as TMDB does: a "|" means one of them, a "," all of them or, without, none. */
  globalThis.fetch = (async (input: string) => {
    const { pathname, searchParams } = new URL(String(input));
    if (pathname.endsWith("/search/keyword"))
      return Response.json({ results: [{ id: 7, name: "lego" }] });
    const wanted = (searchParams.get("with_genres") ?? "").split("|").filter(Boolean).map(Number);
    const unwanted = (searchParams.get("without_genres") ?? "").split(",").map(Number);
    const isUpToPg = searchParams.get("certification.lte") === "PG";
    const results = found.filter(
      ({ genre_ids = [], ...more }) =>
        !(isUpToPg && "rated" in more) &&
        (!wanted.length || genre_ids.some((one) => wanted.includes(one))) &&
        !genre_ids.some((one) => unwanted.includes(one)),
    );
    return Response.json({ results });
  }) as typeof fetch;
  const lego = KIDS_FRANCHISES.find(({ key }) => key === "lego")!;
  const names = (await franchiseFetcher("made-up", lego)(1)).map(({ id, name }) => [id, name]);
  assert.deepEqual(names, [
    ["tmdb:movie:11", "The Lego Movie"],
    ["tmdb:tv:11", "The Lego Movie"],
  ]);
});
