import { act, renderElement } from "./helpers/picker-dom.tsx";
import { turns } from "./helpers/flaky-service.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import type { SkipSegment } from "@/lib/skip-intro";
import type { PlayEpisode } from "@/lib/view";

const { prefetchSegments, useSkipSegments } = await import("@/lib/skip-intro");
const { fetchIntroDbSegments, setTheIntroDbApiKey } = await import("@/lib/skip-intro/theintrodb");

const MINUTES_24 = 1_440;
const INTRO = { intro: [{ start_ms: 60_000, end_ms: 150_000 }] };
const NO_CHAPTERS: never[] = [];

let made = 0;

/** MyAnimeList's numbers of the films. */
const FILMS = ["8", "1009", "1015"];
/** TheIntroDB refuses an anime series without an episode and does not find a film with one. */
function answers(query: URLSearchParams): Response {
  const isFilm = FILMS.includes(query.get("mal_id") ?? "");
  if (query.has("imdb_id") || isFilm !== query.has("episode")) return Response.json(INTRO);
  return Response.json({ error: "made up" }, { status: isFilm ? 404 : 400 });
}

/** Kitsu's entry N is 1000 + N at MyAnimeList (none above 900) and 2000 + N at AniDB (none above 950). */
function databases(introDb: (query: URLSearchParams) => Response = answers) {
  const asked: Record<string, string>[] = [];
  const aniSkip: string[] = [];
  let mappings = 0;
  // Another key empties what TheIntroDB said so far.
  setTheIntroDbApiKey(`made-up-${++made}`);
  globalThis.fetch = (async (input: string) => {
    const address = new URL(String(input), "http://localhost");
    const kitsu = /\/anime\/(\d+)\/mappings$/.exec(address.pathname);
    if (kitsu) {
      mappings += 1;
      const externalId = String(1_000 + Number(kitsu[1]));
      const known = { attributes: { externalSite: "myanimelist/anime", externalId } };
      return Response.json({ data: Number(kitsu[1]) > 900 ? [] : [known] });
    }
    if (address.hostname === "relations.yuna.moe") {
      const id = Number(address.searchParams.get("id"));
      return Response.json(id > 950 ? null : { anidb: 2_000 + id });
    }
    const aired = /^\/v2\/skip-times\/(\d+\/\d+)$/.exec(address.pathname);
    if (aired) aniSkip.push(aired[1]);
    if (address.hostname !== "api.theintrodb.org") return new Response("", { status: 404 });
    const { duration_ms: _, ...query } = Object.fromEntries(address.searchParams);
    asked.push(query);
    return introDb(address.searchParams);
  }) as typeof fetch;
  return { asked, aniSkip, mappings: () => mappings };
}

const title = (id: string, type: Meta["type"] = "series"): Meta => ({ id, type, name: "A title" });
const NUMBER_5: PlayEpisode = { season: 1, episode: 5 };

/** Plays an episode and gives what can be skipped in it, now and later. */
async function plays(t: TestContext, meta: Meta, episode?: PlayEpisode) {
  let segments: SkipSegment[] = [];
  const Player = () => {
    segments = useSkipSegments(meta, episode, NO_CHAPTERS, MINUTES_24);
    return null;
  };
  const page = await renderElement(<Player />);
  t.after(page.unmount);
  await act(turns);
  return () => segments;
}

type Query = Record<string, string>;
type Case = [what: string, meta: Meta, PlayEpisode | undefined, Query | Query[] | null];
const CASES: Case[] = [
  [
    "a Kitsu title by its MyAnimeList id",
    title("kitsu:1"),
    NUMBER_5,
    { mal_id: "1001", episode: "5" },
  ],
  ["a MyAnimeList title by its own id", title("mal:2"), NUMBER_5, { mal_id: "2", episode: "5" }],
  [
    "an AniList title by its own id",
    title("anilist:3"),
    NUMBER_5,
    { anilist_id: "3", episode: "5" },
  ],
  ["an AniDB title by its own id", title("anidb:4"), NUMBER_5, { anidb_id: "4", episode: "5" }],
  [
    "a later season by the entry the episode is from",
    title("kitsu:5"),
    { season: 2, episode: 17, kitsuStreamId: "kitsu:6:4" },
    { mal_id: "1006", episode: "4" },
  ],
  [
    "an anime episode that an addon lists under an id of its own",
    title("some-addon:5"),
    { season: 1, episode: 1, kitsuStreamId: "mal:7:1" },
    { mal_id: "7", episode: "1" },
  ],
  ["a film without an episode", title("mal:8", "movie"), undefined, { mal_id: "8" }],
  [
    "a film that is listed as its only episode",
    title("kitsu:9", "movie"),
    { season: 1, episode: 1, kitsuStreamId: "kitsu:9:1" },
    [{ mal_id: "1009", episode: "1" }, { mal_id: "1009" }],
  ],
  [
    "a film that is listed as a special",
    title("mal:8", "movie"),
    { season: 0, episode: 1 },
    { mal_id: "8" },
  ],
  ["a film that the search calls an anime", title("mal:8", "anime"), undefined, { mal_id: "8" }],
  [
    "a film on the page of its series",
    title("kitsu:14"),
    { season: 1, episode: 1, kitsuStreamId: "kitsu:15:1" },
    [{ mal_id: "1015", episode: "1" }, { mal_id: "1015" }],
  ],
  [
    "an episode that only its video names",
    title("some-addon:16"),
    { season: 1, episode: 9, videoId: "anilist:17:4" },
    { anilist_id: "17", episode: "4" },
  ],
  [
    "a special by its number in the entry that it names",
    title("kitsu:12"),
    { season: 0, episode: 3, kitsuStreamId: "kitsu:18:1" },
    { mal_id: "1018", episode: "1" },
  ],
  [
    "a Kitsu title that MyAnimeList does not have by its AniDB id",
    title("kitsu:901"),
    NUMBER_5,
    { anidb_id: "2901", episode: "5" },
  ],
  [
    "an anime with an IMDb id by that one",
    title("kitsu:10"),
    { ...NUMBER_5, kitsuStreamId: "kitsu:10:5", imdbId: "tt10", imdbSeason: 3, imdbEpisode: 2 },
    { imdb_id: "tt10", season: "3", episode: "2" },
  ],
  ["no later season that names no entry", title("mal:11"), { season: 2, episode: 5 }, null],
  [
    "no special that names no entry, since a regular episode has that number too",
    title("kitsu:12"),
    { season: 0, episode: 1 },
    null,
  ],
  [
    "no episode of a later IMDb season whose entry nobody knows",
    title("mal:19"),
    { season: 1, episode: 5, imdbSeason: 2, imdbEpisode: 5 },
    null,
  ],
  [
    "no id that only looks like one",
    title("my-mal:20:5"),
    { season: 1, episode: 5, kitsuStreamId: "kitsu:21:5:1", videoId: "x-kitsu:21:5" },
    null,
  ],
  ["no Kitsu title that nobody else has", title("kitsu:951"), NUMBER_5, null],
  ["no title of an addon's own", title("some-addon:14"), NUMBER_5, null],
];

for (const [what, meta, episode, query] of CASES) {
  test(`the player asks TheIntroDB for ${what}`, async (t) => {
    const { asked } = databases();
    const segments = await plays(t, meta, episode);
    assert.deepEqual(asked, query ? [query].flat() : []);
    assert.deepEqual(
      segments(),
      query ? [{ kind: "intro", startSec: 60, endSec: 150, source: "introdb" }] : [],
    );
  });
}

test("a list of episodes does not use up what TheIntroDB allows", async () => {
  const { asked, mappings } = databases();
  for (let id = 50; id < 60; id++) prefetchSegments(title(`kitsu:${id}`), NUMBER_5);
  await turns();
  assert.deepEqual([asked.length, mappings()], [0, 10], "the player asks with the length");
});

test("an episode is asked for without the number of a film only when it is the first", async (t) => {
  const { asked } = databases(() => new Response("", { status: 404 }));
  await plays(t, title("mal:41"), NUMBER_5);
  assert.deepEqual(asked, [{ mal_id: "41", episode: "5" }]);
});

test("AniSkip is asked for the entry that TheIntroDB is asked for", async (t) => {
  const later = { season: 1, episode: 13, kitsuStreamId: "kitsu:6:1" };
  for (const [meta, episode, entry] of [
    [title("kitsu:5"), later, "1006/1"],
    [title("mal:7"), NUMBER_5, "7/5"],
    [title("kitsu:12"), { season: 0, episode: 1 }, null],
  ] as const) {
    const { aniSkip } = databases();
    await plays(t, meta, episode);
    assert.deepEqual(aniSkip, entry ? [entry] : []);
  }
  const { aniSkip } = databases();
  prefetchSegments(title("kitsu:5"), later);
  await turns();
  assert.deepEqual(aniSkip, ["1006/1"], "also early");
});

test("a later season that names no entry is asked for as the one that AniZip knows", async (t) => {
  const { asked, aniSkip } = databases();
  const others = globalThis.fetch;
  const episodes = { 15: { seasonNumber: 2, episodeNumber: 3 } };
  globalThis.fetch = (async (input: string) =>
    String(input).includes("api.ani.zip")
      ? Response.json({ mappings: { kitsu_id: 70 }, episodes })
      : others(input)) as typeof fetch;
  await plays(t, title("kitsu:70"), { season: 2, episode: 3, imdbSeason: 2, imdbEpisode: 3 });
  // Requests to AniZip keep a real distance from the one before.
  for (let wait = 0; wait < 200 && !aniSkip.length; wait++)
    await act(() => new Promise<void>((done) => setTimeout(done, 10)));
  await act(turns);
  assert.deepEqual([asked, aniSkip], [[{ mal_id: "1070", episode: "15" }], ["1070/15"]]);
});

test("another entry with the same season and number is asked for as well", async (t) => {
  const { asked } = databases();
  let play: (entry: number) => void = () => {};
  const Player = () => {
    const [entry, setEntry] = useState(42);
    play = setEntry;
    const episode = { ...NUMBER_5, kitsuStreamId: `mal:${entry}:5` };
    useSkipSegments(title("some-addon:42"), episode, NO_CHAPTERS, MINUTES_24);
    return null;
  };
  const page = await renderElement(<Player />);
  t.after(page.unmount);
  await act(turns);
  await act(() => (play(43), turns()));
  assert.deepEqual(
    asked.map((query) => query.mal_id),
    ["42", "43"],
  );
});

test("a refusal of an IMDb id is still told and leaves TheIntroDB alone for a while", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { asked } = databases(() => new Response("", { status: 400 }));
  const episode = { ...NUMBER_5, imdbId: "tt44" };
  await plays(t, title("mal:44"), episode);
  await plays(t, title("mal:45"), { ...episode, imdbId: "tt45" });
  assert.deepEqual([asked.length, warn.mock.callCount()], [1, 1]);
});

test("TheIntroDB is not asked for an id that only ends like one of an anime", async () => {
  const { asked } = databases();
  for (const id of ["my-mal:20", "mal:20:5", "mal:x"])
    assert.deepEqual(await fetchIntroDbSegments(id, NUMBER_5, MINUTES_24), []);
  assert.deepEqual(asked, []);
});

test("the next episode is asked for as well", async (t) => {
  const { asked } = databases();
  let next: (number: number) => void = () => {};
  const Player = () => {
    const [episode, setEpisode] = useState(1);
    next = setEpisode;
    useSkipSegments(title("mal:40"), { season: 1, episode }, NO_CHAPTERS, MINUTES_24);
    return null;
  };
  const page = await renderElement(<Player />);
  t.after(page.unmount);
  await act(turns);
  await act(() => (next(2), turns()));
  assert.deepEqual(
    asked.map((query) => query.episode),
    ["1", "2"],
  );
});

test("an episode the anime entry does not have keeps TheIntroDB there for the next title", async (t) => {
  const { asked } = databases((query) =>
    query.get("mal_id") === "20"
      ? Response.json({ error: "mal id 20 has no episode 5" }, { status: 400 })
      : Response.json(INTRO),
  );
  for (const id of ["mal:20", "mal:20", "mal:21"]) await plays(t, title(id), NUMBER_5);
  assert.deepEqual(
    asked.map((query) => query.mal_id),
    ["20", "21"],
  );
});

test("Kitsu is asked once for the id that both databases need", async (t) => {
  const { mappings } = databases();
  await plays(t, title("kitsu:30"), NUMBER_5);
  assert.equal(mappings(), 1);
});

test("a player that is left while Kitsu still answers asks TheIntroDB for nothing", async () => {
  const { asked } = databases();
  const others = globalThis.fetch;
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  globalThis.fetch = (async (input: string) => (await held, others(input))) as typeof fetch;
  const Player = () => (
    useSkipSegments(title("kitsu:31"), NUMBER_5, NO_CHAPTERS, MINUTES_24),
    null
  );
  const page = await renderElement(<Player />);
  await page.unmount();
  answer();
  await turns();
  assert.deepEqual(asked, []);
});
