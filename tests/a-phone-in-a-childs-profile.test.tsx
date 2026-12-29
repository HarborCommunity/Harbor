import { act } from "./helpers/picker-dom.tsx";
import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { settle } from "./helpers/window-keys.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { saveLocalCw } from "@/lib/local-cw";
import { mayChildHave } from "@/lib/made-for-children";

// A phone is paired with Harbor on the PC, where the profile of a child is open.

const [FAMILY, KIDS, ANIMATION, HORROR, DRAMA] = [10751, 10762, 16, 27, 18];
/** The one series that the add-on of these tests has sources for. */
const SERIES = "tt0903747";
const genres = (...ids: number[]) => ({ genres: ids.map((id) => ({ id, name: "" })) });
/** `rated` in the United States, "PG R" when one of its versions is for grown-ups. */
const film = (rated: string, ...ids: number[]) => {
  const release_dates = rated.split(" ").map((certification) => ({ certification }));
  return { ...genres(...ids), release_dates: { results: [{ iso_3166_1: "US", release_dates }] } };
};
const show = (rating: string, ...ids: number[]) => ({
  ...genres(...ids),
  content_ratings: { results: rating ? [{ iso_3166_1: "US", rating }] : [] },
});

type Title = { genres: object[] };
/** Titles that TMDB takes its time with. */
const slow: Record<string, Promise<void>> = {};
/** Harbor with a phone. `titles` is what TMDB knows, by kind and number; null is no connection. */
async function withPhone(t: TestContext, titles: Record<string, Title | null>, isChild = true) {
  const harbor = await wholeHarbor(t, {}, { tmdbKey: "made-up" }, { isChild });
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const { hostname, pathname } = new URL(String(input), "http://localhost");
    if (hostname !== "api.themoviedb.org") return others(input, init);
    if (pathname.endsWith("/external_ids")) return Response.json({ imdb_id: SERIES });
    const [, kind, id] = /\/3\/(movie|tv)\/(\d+)$/.exec(pathname) ?? [];
    const title = titles[`${kind}:${id}`];
    if (slow[`${kind}:${id}`]) await slow[`${kind}:${id}`];
    if (title === null) throw new TypeError("Failed to fetch");
    return Response.json(title ? { id: Number(id), title: "It", name: "It", ...title } : {});
  }) as typeof fetch;
  const asks = async (detail: object) => {
    await act(() => window.dispatchEvent(new CustomEvent("harbor:remote-open", { detail })));
    await settle(500);
  };
  return {
    ...harbor,
    asks,
    /** Whether the page of the title opens. */
    opens: async (kind: "movie" | "tv", id: number) => {
      const metaType = kind === "movie" ? "movie" : "series";
      const name = `The title ${id}`;
      await asks({ action: "openMeta", metaId: `tmdb:${kind}:${id}`, metaType, name });
      return harbor.text().includes(name);
    },
  };
}
/** The first episode of the series with this number. Harbor remembers what TMDB said of each. */
const first = (id: number) => ({
  ...{ action: "playMeta", metaId: `tmdb:tv:${id}`, metaType: "series", name: "A series" },
  ...{ season: 1, episode: 1 },
});

test("a phone plays nothing in a child's profile that is not for children", async (t) => {
  const { asks, isLooking } = await withPhone(t, { "tv:1": show("TV-MA", DRAMA) });
  await asks(first(1));
  assert.equal(isLooking(), false);
});

test("a phone still plays for a child what is made for children", async (t) => {
  const { asks, isLooking } = await withPhone(t, { "tv:2": show("TV-Y", KIDS) });
  await asks(first(2));
  assert.equal(isLooking(), true);
});

test("a phone still plays everything for a grown-up", async (t) => {
  const { asks, isLooking } = await withPhone(t, { "tv:3": null }, false);
  await asks(first(3));
  assert.equal(isLooking(), true);
});

test("a phone opens for a child what Harbor's own rows for children could bring", async (t) => {
  const { opens } = await withPhone(t, {
    "movie:11": film("PG", FAMILY),
    "movie:12": film("G", ANIMATION),
    "movie:13": film("R", ANIMATION),
    "movie:14": film("PG", DRAMA),
    "movie:15": film("PG", FAMILY, HORROR),
    "movie:16": film("", FAMILY),
    "movie:17": { ...film("PG", FAMILY), adult: true } as Title,
    "movie:18": null,
    "movie:19": film("PG R", FAMILY),
    "tv:21": show("", KIDS),
    "tv:22": show("TV-PG", FAMILY),
    "tv:23": show("TV-14", FAMILY),
    "tv:24": show("TV-Y", ANIMATION),
    "tv:25": show("TV-Y7", KIDS, HORROR),
  });
  const opened: string[] = [];
  for (const id of [11, 12, 13, 14, 15, 16, 17, 18, 19])
    if (await opens("movie", id)) opened.push(`movie:${id}`);
  for (const id of [21, 22, 23, 24, 25]) if (await opens("tv", id)) opened.push(`tv:${id}`);
  assert.deepEqual(opened, ["movie:11", "movie:12", "tv:21", "tv:22"]);
});

test("of two titles that a phone asks for, the later one stays", async (t) => {
  let go = () => {};
  slow["movie:31"] = new Promise((done) => (go = done));
  const { opens, text } = await withPhone(t, {
    "movie:31": film("G", FAMILY),
    "movie:32": film("G", FAMILY),
  });
  assert.equal(await opens("movie", 31), false);
  assert.equal(await opens("movie", 32), true);
  await act(async () => go());
  await settle(500);
  assert.ok(text().includes("The title 32"));
  assert.ok(!text().includes("The title 31"));
});

test("without a key of TMDB the genres of Cinemeta decide, as on the kids page", async () => {
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string) => {
    const id = /tt\d+/.exec(String(input))![0];
    if (id === "tt0000044") throw new TypeError("Failed to fetch");
    const genres = { tt0000041: ["Family"], tt0000042: ["Drama", "Horror"] }[id];
    return Response.json(genres ? { meta: { id, type: "movie", name: "It", genres } } : {});
  }) as typeof fetch;
  const may = (id: string) => mayChildHave("", { id, type: "movie" });
  const said = await Promise.all(["tt0000041", "tt0000042", "tt0000043", "tt0000044"].map(may));
  globalThis.fetch = others;
  assert.deepEqual(said, [true, false, false, false]);
});

/** A key that TMDB refuses, and Cinemeta that knows one title. */
async function withRefusedKey(ask: () => Promise<boolean[]>) {
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string) => {
    const address = String(input);
    if (address.includes("themoviedb")) return Response.json({ status_code: 7 }, { status: 401 });
    const meta = { id: "tt0000051", type: "movie", name: "It", genres: ["Family"] };
    return Response.json(address.includes(meta.id) ? { meta } : {});
  }) as typeof fetch;
  const said = await ask();
  globalThis.fetch = others;
  return said;
}

test("a key that TMDB refuses counts as none, as on the kids page", async () => {
  const may = (id: string) => mayChildHave("refused", { id, type: "movie" });
  const said = await withRefusedKey(async () => [await may("tt0000051"), await may("tt0000052")]);
  assert.deepEqual(said, [true, false]);
});

test("what a child has begun itself still plays when nobody can say what it is", async (t) => {
  await withPhone(t, { "movie:61": null, "movie:62": film("R", DRAMA), "movie:63": null });
  const begun = [61, 62].map((id) => ({ id: `tmdb:movie:${id}`, type: "movie", name: "It" }));
  for (const one of begun)
    saveLocalCw({ ...one, positionMs: 60_000, durationMs: 600_000, t: 1 } as never, "one");
  const may = (id: number) => mayChildHave("made-up", { id: `tmdb:movie:${id}`, type: "movie" });
  assert.deepEqual(await Promise.all([61, 62, 63].map(may)), [true, false, false]);
});

const isChildsWorld = () => document.querySelector('div[data-kids="on"]') !== null;
/** Whether Harbor is still in the child's profile after a phone has asked for the one of the parent. */
async function staysWhenAsked(t: TestContext, parentPinHash: string | null) {
  const key = "harbor.profiles.v1";
  const before = () => {
    const state = JSON.parse(localStorage.getItem(key)!);
    state.profiles[1].kid.parentPinHash = parentPinHash;
    localStorage.setItem(key, JSON.stringify(state));
  };
  await wholeHarbor(t, {}, {}, { isChild: true, before });
  assert.equal(isChildsWorld(), true);
  const event = new CustomEvent("harbor:remote-set-profile", { detail: "parent" });
  await act(() => window.dispatchEvent(event));
  await settle(500);
  return isChildsWorld();
}

test("a phone does not leave a child's profile that has the PIN of a parent", async (t) => {
  assert.equal(await staysWhenAsked(t, "a-hash"), true);
});

test("a phone still leaves a child's profile without such a PIN", async (t) => {
  assert.equal(await staysWhenAsked(t, null), false);
});
