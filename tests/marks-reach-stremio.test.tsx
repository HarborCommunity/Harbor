import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { useEffect } from "react";
import { down, json } from "./helpers/flaky-service.ts";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { act } from "./helpers/picker-dom.tsx";
import { wholePage } from "./helpers/whole-page.tsx";
import { later, settle } from "./helpers/window-keys.tsx";

const { useAuth } = await import("@/lib/auth");
const { meta: askCinemeta } = await import("@/lib/cinemeta");
const { isManuallyWatched } = await import("@/lib/manual-watched");
const { markMovieWatched, unmarkMovieWatched } = await import("@/lib/mark-watched");
const { setContextWatched } = await import("@/lib/media-context-actions");
const { isMovieWatchedLocal } = await import("@/lib/movie-watched");
const { useProfiles } = await import("@/lib/profiles");
const { startMarksRetry } = await import("@/lib/stremio-marks-retry");
const { stremioSessionKey } = await import("@/lib/stremio-session");
const { decodeWatchedEpisodes, encodeWatchedEpisodes } = await import("@/lib/stremio-watched");
const { reconcileRemoteWatched } = await import("@/lib/stremio-watched-pull");
const { useAnimeWatchedRouting } =
  await import("@/views/detail/anime-episodes/use-anime-watched-routing");
const { useMarkSeason } = await import("@/views/detail/series-episodes/use-mark-season");

type Person = "anna" | "ben";
type Item = {
  _id: string;
  _mtime: string;
  state: { watched?: string | null; flaggedWatched?: number };
};
const ALL = ["1:1", "1:2", "1:3", "1:4"];
/** An add-on that has titles, for people who do not want Cinemeta. */
const TITLES = {
  transportUrl: "https://titles.example/manifest.json",
  manifest: {
    id: "titles",
    name: "Titles",
    version: "1.0.0",
    resources: ["meta"],
    types: ["series"],
    idPrefixes: ["tt"],
    catalogs: [],
  },
};

/** What does not answer. */
const nothing = () => false;
const everything = () => true;
/** Long enough for a service that is asked again after a minute. */
const SOON = 130;

let homes = 0;

/**
 * Anna and Ben each have a Stremio account, and there are a film and a series to mark.
 * Harbor has the list of episodes already, unless it is `unknown`. The page can have a `list` too:
 * by the numbers that Stremio counts with, or by those of another service, which lacks one.
 */
async function home(
  t: TestContext,
  { unknown = false, byAddons = false, country = "", list = "" as "" | "its own" | "another" } = {},
) {
  homes += 1;
  const film = { id: `tt960000${homes}`, type: "movie", name: "A film" };
  const series = { id: `tt970000${homes}`, type: "series", name: "A series" };
  const videos = [1, 2, 3, 4].map((episode) => ({
    id: `${series.id}:1:${episode}`,
    name: `Part ${episode}`,
    season: 1,
    episode,
    released: "2020-01-01T00:00:00.000Z",
  }));
  const others = videos.slice(1).map((video) => ({ ...video, id: `tmdb:${video.id}` }));
  const accounts = new Map<string, Map<string, Item>>();
  const library = (authKey: string) => {
    if (!accounts.has(authKey)) accounts.set(authKey, new Map());
    return accounts.get(authKey)!;
  };
  const services = {
    silent: nothing as (address: string) => boolean,
    /** true: Stremio takes its time. */
    slow: false,
    writes: 0,
    episodes: videos,
  };
  const waiting: (() => void)[] = [];
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const address = String(input);
    if (services.silent === everything) throw new TypeError("Failed to fetch");
    if (services.silent(address)) return down();
    if (address.includes(`/meta/series/${series.id}.json`))
      return json({
        meta: { ...series, videos: services.episodes, country, genres: country && ["Animation"] },
      });
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (address.endsWith("/addonCollectionGet")) return json({ result: { addons: [TITLES] } });
    if (address.endsWith("/login")) {
      const _id = body.email.split("@")[0];
      return json({ result: { authKey: `key-${_id}`, user: { _id, email: body.email } } });
    }
    if (!address.includes("/datastore")) return json({ result: [], metas: [] });
    if (services.slow) await new Promise<void>((answer) => waiting.push(answer));
    if (address.endsWith("/datastorePut")) {
      services.writes += 1;
      for (const item of body.changes) library(body.authKey).set(item._id, structuredClone(item));
      return json({ result: { success: true } });
    }
    const held = [...library(body.authKey).values()];
    return json({ result: held.filter(({ _id }) => body.ids?.includes(_id)) });
  }) as typeof fetch;

  let now!: { auth: ReturnType<typeof useAuth>; profiles: ReturnType<typeof useProfiles> };
  let markSeason!: (watched: boolean) => void;
  let markAnimeSeason!: (watched: boolean) => void;
  function House() {
    now = { auth: useAuth(), profiles: useProfiles() };
    markSeason = useMarkSeason({
      meta: { ...series, videos: list && (list === "another" ? others : videos) } as never,
      imdbId: series.id,
      active: 1,
      enrichedEpisodes: videos.map(({ released, ...episode }) => ({
        ...episode,
        airDate: released,
        seasonNumber: 1,
        episodeNumber: episode.episode,
      })) as never,
      simklConnected: false,
    });
    const { markMany } = useAnimeWatchedRouting(series as never, [], undefined, series.id);
    const rows = videos.map(({ id, episode, released }) => ({
      id,
      number: episode,
      imdbSeason: 1,
      imdbEpisode: episode,
      airdate: released,
    }));
    markAnimeSeason = (watched) => markMany(rows as never, watched);
    useEffect(startMarksRetry, []);
    useEffect(() => {
      if (!unknown) void askCinemeta("series", series.id);
    }, []);
    return null;
  }
  const ids = { anna: `p-anna-${homes}`, ben: `p-ben-${homes}` };
  const view = await openHarbor(wholePage(<House />), () => {
    const person = { avatar: null, color: "#888888", createdAt: 1, kid: null, passwordHash: null };
    const profiles = (["anna", "ben"] as const).map((name) => ({
      ...person,
      id: ids[name],
      name,
      isPrimary: name === "anna",
      shareStremioWith: null,
    }));
    const settings = JSON.stringify({ profilePromptInterval: "never" });
    localStorage.setItem("harbor.profiles.v1", JSON.stringify({ profiles, activeId: ids.anna }));
    localStorage.setItem("harbor.settings", settings);
    localStorage.setItem("harbor.settings.shared", settings);
    for (const name of ["anna", "ben"] as const)
      localStorage.setItem(
        stremioSessionKey(ids[name]),
        JSON.stringify({ authKey: `key-${name}`, user: { _id: name, email: "" } }),
      );
  });
  t.after(view.unmount);
  // The page writes its own settings there while it opens.
  if (byAddons) localStorage.setItem("harbor.settings", '{"addonOnlyMetadata":true}');

  /** Packing the marks takes real turns. */
  const goesOn = async () => {
    for (let turn = 0; turn < 8; turn += 1) await settle();
  };
  return {
    services,
    /** The list of episodes by which another service counts. */
    others,
    /** What was asked while Stremio took its time is answered now. */
    answers: async () => {
      services.slow = false;
      for (const answer of waiting.splice(0)) answer();
      await goesOn();
    },
    isBackOnline: async () => {
      await act(() => void window.dispatchEvent(new Event("online")));
      await goesOn();
    },
    restarts: async () => {
      await view.restart();
      await goesOn();
    },
    opens: async (name: Person) => {
      await act(() => void now.profiles.selectProfile(ids[name]));
      await settle();
    },
    signsIn: async (name: string) => {
      await act(() => now.auth.signIn(`${name}@home.example`, "made up"));
      await settle();
    },
    marksSeason: async (watched: boolean) => {
      await act(() => markSeason(watched));
      await goesOn();
    },
    /** The same on the page of an anime, which has a list of its own. */
    marksAnimeSeason: async (watched: boolean) => {
      await act(() => markAnimeSeason(watched));
      await goesOn();
    },
    marksFilm: async (watched: boolean) => {
      await act(() => (watched ? markMovieWatched : unmarkMovieWatched)(film as never, film.id));
      await goesOn();
    },
    /** Ticks an episode in its menu. */
    ticks: async (episode: number) => {
      const chosen = { imdbId: series.id, episode: { season: 1, episode } };
      await act(() => setContextWatched(series as never, true, chosen));
      await goesOn();
    },
    /** What the account holds of the series cannot be read any more. */
    spoils: (name: Person) =>
      library(`key-${name}`).set(series.id, {
        ...series,
        _id: series.id,
        _mtime: "2020-01-01T00:00:00.000Z",
        state: { watched: "broken" },
      }),
    /** On a phone somebody has watched on: that is all the account knows. */
    onAPhone: async (name: Person, ...episodes: string[]) => {
      const watched = await encodeWatchedEpisodes(new Set(episodes), videos as never);
      const _mtime = new Date(Date.now() + 1_000).toISOString();
      library(`key-${name}`).set(series.id, {
        ...series,
        _id: series.id,
        _mtime,
        state: { watched },
      });
    },
    /** Home takes over what the account of the one who is there has. */
    arrives: async () => {
      reconcileRemoteWatched([...library(now.auth.authKey!).values()] as never);
      await goesOn();
    },
    /** What is marked here for the one who is there: the episodes, and the film. */
    here: () => [
      ALL.filter((_, i) => isManuallyWatched(series.id, 1, i + 1)),
      isMovieWatchedLocal(film.id),
    ],
    /** The same in an account. */
    inAccount: async (name: string) => {
      const held = library(`key-${name}`);
      const ticked = await decodeWatchedEpisodes(
        held.get(series.id)?.state.watched,
        videos as never,
      );
      return [[...ticked].sort(), !!held.get(film.id)?.state.flaggedWatched];
    },
  };
}

for (const last of [true, false])
  test(`a season that is pressed twice in a hurry ends ${last ? "watched" : "unwatched"}, here and in the account`, async (t) => {
    const house = await home(t);
    await house.marksSeason(last);
    house.services.slow = true;
    await house.marksSeason(!last);
    await house.marksSeason(last);
    await house.answers();
    assert.deepEqual(house.here()[0], last ? ALL : []);
    assert.deepEqual((await house.inAccount("anna"))[0], last ? ALL : []);
  });

test("who changes their mind while the connection goes has the last word", async (t) => {
  const house = await home(t);
  house.services.slow = true;
  await house.marksSeason(true);
  // The first press still gets there.
  house.services.silent = () => house.services.writes > 0;
  await house.marksSeason(false);
  await house.answers();
  assert.deepEqual((await house.inAccount("anna"))[0], ALL);
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual((await house.inAccount("anna"))[0], []);
});

test("the list of the page is enough when it counts as Stremio does", async (t) => {
  const house = await home(t, { list: "its own", unknown: true });
  house.services.silent = (address) => address.includes("/meta/series/");
  await house.marksSeason(true);
  assert.deepEqual((await house.inAccount("anna"))[0], ALL);
});

test("and is not used when it has other numbers", async (t) => {
  const house = await home(t, { list: "another" });
  await house.marksSeason(true);
  assert.deepEqual((await house.inAccount("anna"))[0], ALL);
});

test("nor is such a list taken from an add-on", async (t) => {
  const house = await home(t, { byAddons: true });
  const { episodes } = house.services;
  house.services.episodes = house.others;
  await house.marksSeason(true);
  assert.equal(house.services.writes, 0);
  house.services.episodes = episodes;
  await later(SOON);
  assert.deepEqual((await house.inAccount("anna"))[0], ALL);
});

test("who takes titles only from add-ons has the marks in the account too", async (t) => {
  const house = await home(t, { byAddons: true });
  await house.marksSeason(true);
  assert.deepEqual(await house.inAccount("anna"), [ALL, false]);
  house.services.silent = everything;
  await house.marksSeason(false);
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [[], false]);
});

for (const [what, country, sent] of [
  ["a cartoon", "United States", ALL],
  // Stremio has it under another numbering.
  ["an anime", "Japan", []],
] as const)
  test(`the season of ${what} ${sent.length > 0 ? "gets into the account" : "stays on this PC"}`, async (t) => {
    const house = await home(t, { country });
    await house.marksSeason(true);
    await house.marksAnimeSeason(true);
    await later(SOON);
    assert.deepEqual(house.here()[0], ALL);
    assert.deepEqual((await house.inAccount("anna"))[0], sent);
  });

test("the button of a season on the page of an anime tells the account as well", async (t) => {
  const house = await home(t);
  await house.marksAnimeSeason(true);
  assert.deepEqual((await house.inAccount("anna"))[0], ALL);
});

const silences = [
  ["there is no connection", everything, false],
  ["Stremio does not answer", (address: string) => address.includes("/datastore"), false],
  ["nobody tells the episodes", (address: string) => address.includes("/meta/series/"), true],
] as const;
for (const [name, silent, unknown] of silences)
  test(`what is marked while ${name} gets into the account later`, async (t) => {
    const house = await home(t, { unknown });
    house.services.silent = silent;
    await house.marksSeason(true);
    await house.marksFilm(true);
    house.services.silent = nothing;
    await later(SOON);
    assert.deepEqual(await house.inAccount("anna"), [ALL, true]);
  });

test("also when Harbor is closed before, and only once", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.marksSeason(true);
  await house.marksFilm(true);
  house.services.silent = nothing;
  await house.restarts();
  assert.deepEqual(await house.inAccount("anna"), [ALL, true]);
  await later(600);
  assert.equal(house.services.writes, 2);
});

test("and as soon as the connection is back", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.marksFilm(true);
  house.services.silent = nothing;
  await house.isBackOnline();
  assert.deepEqual(await house.inAccount("anna"), [[], true]);
});

test("what has got there or is on its way is not sent once more", async (t) => {
  const house = await home(t);
  await house.marksSeason(true);
  await house.ticks(2);
  await house.marksFilm(true);
  const { writes } = house.services;
  await later(600);
  assert.equal(house.services.writes, writes);

  house.services.silent = everything;
  await house.marksFilm(false);
  house.services.silent = nothing;
  house.services.slow = true;
  await house.isBackOnline();
  await house.isBackOnline();
  await house.answers();
  assert.equal(house.services.writes, writes + 1);
});

test("a title that cannot be sent does not hold up the others", async (t) => {
  const house = await home(t);
  house.spoils("anna");
  house.services.silent = everything;
  await house.marksSeason(true);
  await house.marksFilm(true);
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [[], true]);
});

test("an episode that is ticked in its menu meanwhile gets there too", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.ticks(2);
  assert.deepEqual(house.here()[0], ["1:2"]);
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [["1:2"], false]);
});

test("nor is something forgotten when one episode more is ticked that Stremio does not have", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.ticks(2);
  house.services.silent = nothing;
  await house.ticks(9);
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [["1:2"], false]);
});

test("what waits gets into nobody else's account", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.marksSeason(true);
  await house.marksFilm(true);
  await house.opens("ben");
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual(await house.inAccount("ben"), [[], false]);
  await house.opens("anna");
  await later(SOON);
  assert.deepEqual(await house.inAccount("ben"), [[], false]);
  assert.deepEqual(await house.inAccount("anna"), [ALL, true]);
});

test("nor are the marks sent of who is opened while it is on its way", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.marksSeason(true);
  await house.marksFilm(true);
  house.services.silent = nothing;
  house.services.slow = true;
  await house.isBackOnline();
  await house.opens("ben");
  await house.answers();
  assert.equal(house.services.writes, 1);
});

test("what waits for somebody still does when they have gone and another title gets there", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.marksFilm(true);
  house.services.silent = nothing;
  house.services.slow = true;
  await house.marksSeason(true);
  await house.opens("ben");
  await house.answers();
  await house.opens("anna");
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [ALL, true]);
});

test("nor into another account of the same person", async (t) => {
  const house = await home(t);
  house.services.silent = (address) => address.includes("/datastore");
  await house.marksSeason(true);
  await house.marksFilm(true);
  await house.signsIn("second");
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual(await house.inAccount("second"), [[], false]);
  await house.signsIn("anna");
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [ALL, true]);
});

test("what is taken back without a connection does not come back from the account", async (t) => {
  const house = await home(t);
  await house.marksSeason(true);
  await house.marksFilm(true);
  assert.deepEqual(await house.inAccount("anna"), [ALL, true]);
  house.services.silent = everything;
  await house.marksSeason(false);
  await house.marksFilm(false);
  await house.onAPhone("anna", "1:1", "1:2");
  house.services.silent = nothing;
  await house.arrives();
  assert.deepEqual(house.here(), [[], false]);
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [[], false]);
});

test("marks that arrive from the account are not sent back to it", async (t) => {
  const house = await home(t);
  await house.onAPhone("anna", "1:1", "1:2");
  await house.arrives();
  assert.deepEqual(house.here(), [["1:1", "1:2"], false]);
  await later(SOON);
  assert.equal(house.services.writes, 0);
});
