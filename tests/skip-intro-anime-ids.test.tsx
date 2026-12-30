import { act, renderElement } from "./helpers/picker-dom.tsx";
import { turns } from "./helpers/flaky-service.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import type { SkipSegment } from "@/lib/skip-intro";
import type { PlayEpisode } from "@/lib/view";

const { prefetchSegments, useSkipSegments } = await import("@/lib/skip-intro");
const { setTheIntroDbApiKey } = await import("@/lib/skip-intro/theintrodb");

const MINUTES_24 = 1_440;
const INTRO = { intro: [{ start_ms: 60_000, end_ms: 150_000 }] };
const NO_CHAPTERS: never[] = [];

let made = 0;

/** The databases as they answer. Kitsu's entry N is MyAnimeList's 1000 + N, above 900 it has none. */
function databases(introDb: (query: URLSearchParams) => Response = () => Response.json(INTRO)) {
  const asked: Record<string, string>[] = [];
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
    if (address.hostname !== "api.theintrodb.org") return new Response("", { status: 404 });
    const { duration_ms: _, ...query } = Object.fromEntries(address.searchParams);
    asked.push(query);
    return introDb(address.searchParams);
  }) as typeof fetch;
  return { asked, mappings: () => mappings };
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

type Case = [what: string, meta: Meta, PlayEpisode | undefined, Record<string, string> | null];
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
    { mal_id: "1009" },
  ],
  [
    "an anime with an IMDb id by that one",
    title("kitsu:10"),
    { ...NUMBER_5, kitsuStreamId: "kitsu:10:5", imdbId: "tt10", imdbSeason: 3, imdbEpisode: 2 },
    { imdb_id: "tt10", season: "3", episode: "2" },
  ],
  ["no later season that names no entry", title("mal:11"), { season: 2, episode: 5 }, null],
  [
    "no special, whose number is another episode's in the entry",
    title("kitsu:12"),
    { season: 0, episode: 1, kitsuStreamId: "kitsu:12:1" },
    null,
  ],
  ["no series without an episode", title("mal:13"), undefined, null],
  ["no Kitsu title that MyAnimeList does not have", title("kitsu:901"), NUMBER_5, null],
  ["no title of an addon's own", title("some-addon:14"), NUMBER_5, null],
];

for (const [what, meta, episode, query] of CASES) {
  test(`the player asks TheIntroDB for ${what}`, async (t) => {
    const { asked } = databases();
    const segments = await plays(t, meta, episode);
    assert.deepEqual(asked, query ? [query] : []);
    assert.deepEqual(
      segments(),
      query ? [{ kind: "intro", startSec: 60, endSec: 150, source: "introdb" }] : [],
    );
  });

  test(`so does the early lookup: ${what}`, async () => {
    const { asked } = databases();
    prefetchSegments(meta, episode);
    await turns();
    assert.deepEqual(asked, query ? [query] : []);
  });
}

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

test("an episode the anime entry does not have keeps TheIntroDB there for the next title", async () => {
  const { asked } = databases((query) =>
    query.get("mal_id") === "20"
      ? Response.json({ error: "mal id 20 has no episode 5" }, { status: 400 })
      : Response.json(INTRO),
  );
  for (const id of ["mal:20", "mal:20", "mal:21"]) {
    prefetchSegments(title(id), NUMBER_5);
    await turns();
  }
  assert.deepEqual(
    asked.map((query) => query.mal_id),
    ["20", "21"],
  );
});

test("Kitsu is asked once for the id that both databases need", async () => {
  const { mappings } = databases();
  prefetchSegments(title("kitsu:30"), NUMBER_5);
  await turns();
  assert.equal(mappings(), 1);
});
