import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { deflateSync, inflateSync } from "node:zlib";
import { useEffect } from "react";
import "./_indexeddb-stub.ts";
import { down, json } from "./helpers/flaky-service.ts";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { act } from "./helpers/picker-dom.tsx";
import { wholePage } from "./helpers/whole-page.tsx";
import { later, settle } from "./helpers/window-keys.tsx";

const { useAuth } = await import("@/lib/auth");
const { meta: askCinemeta } = await import("@/lib/cinemeta");
const { isManuallyWatched, setManualWatched } = await import("@/lib/manual-watched");
const { markMovieWatched, unmarkMovieWatched } = await import("@/lib/mark-watched");
const { setContextWatched } = await import("@/lib/media-context-actions");
const { isMovieWatchedLocal, setMovieWatchedLocal } = await import("@/lib/movie-watched");
const { useProfiles } = await import("@/lib/profiles");
const { saveStremioBookmark } = await import("@/lib/stremio");
const { syncSeriesWatchedToStremio } = await import("@/lib/stremio-episode-watched");
const { startMarksRetry } = await import("@/lib/stremio-marks-retry");
const { stremioSessionKey } = await import("@/lib/stremio-session");
const { decodeWatchedEpisodes, encodeWatchedEpisodes } = await import("@/lib/stremio-watched");
const { reconcileRemoteWatched } = await import("@/lib/stremio-watched-pull");
const { cloudLibraryPut, flushWriteQueue } = await import("@/lib/stremio-write-queue");
const { clearStremioTitleHistory } = await import("@/lib/stremio-history");
const { captureMembershipProfile } = await import("@/lib/membership-operations");
const { applyBackup, buildBackup } = await import("@/lib/backup");
const { setSession } = await import("@/lib/trakt/session");
const { useAnimeWatchedRouting } =
  await import("@/views/detail/anime-episodes/use-anime-watched-routing");
const { useMarkSeason } = await import("@/views/detail/series-episodes/use-mark-season");

type Person = "anna" | "ben";
type Item = {
  _id: string;
  _mtime: string;
  state: {
    watched?: string | null;
    flaggedWatched?: number;
    timesWatched?: number;
    timeOffset?: number;
    lastWatched?: string;
    video_id?: string;
  };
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
const stremio = (address: string) => address.includes("/datastore");
const episodes = (address: string) => address.includes("/meta/series/");
const trakt = (address: string) => address.includes("trakt");
/** Long enough for a service that is asked again after a minute. */
const SOON = 130;

let homes = 0;

/**
 * Anna and Ben each have a Stremio account, and there are a film and a series to mark.
 * Harbor has the list of episodes already, unless it is `unknown`. The page can have a `list` too:
 * by the numbers that Stremio counts with, or by those of another service, which lacks one.
 * Harbor can have the film `byTmdb`: then only Stremio calls it by its IMDb id.
 */
async function home(
  t: TestContext,
  {
    unknown = false,
    byAddons = false,
    byTmdb = false,
    country = "",
    list = "" as "" | "its own" | "another",
    onTrakt = false,
  } = {},
) {
  homes += 1;
  const imdb = `tt960000${homes}`;
  const film = { id: byTmdb ? `tmdb:movie:96${homes}` : imdb, type: "movie", name: "A film" };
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
    /** What takes its time. */
    slow: nothing as (address: string) => boolean,
    /** What is never answered. */
    never: nothing as (address: string) => boolean,
    /** true: Stremio does what it is told, but nobody hears that. */
    answersGetLost: false,
    writes: 0,
    /** Every question so far. */
    asked: 0,
    episodes: videos,
  };
  const waiting: (() => void)[] = [];
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const address = String(input);
    services.asked += 1;
    if (services.silent === everything) throw new TypeError("Failed to fetch");
    if (services.silent(address)) return down();
    if (services.slow(address)) await new Promise<void>((answer) => waiting.push(answer));
    if (services.never(address))
      await new Promise((_, giveUp) => init?.signal?.addEventListener("abort", giveUp));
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
    if (address.endsWith("/datastorePut")) {
      services.writes += 1;
      for (const item of body.changes) library(body.authKey).set(item._id, structuredClone(item));
      if (services.answersGetLost) throw new TypeError("Failed to fetch");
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
  if (onTrakt) {
    const createdAt = Math.floor(Date.now() / 1000);
    const session = { accessToken: "made up", refreshToken: "made up", createdAt };
    setSession({ ...session, expiresIn: 90 * 24 * 3600, username: "anna" });
    t.after(() => setSession(null));
  }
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
    /** What was asked while something took its time is answered now. */
    answers: async () => {
      services.slow = nothing;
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
      await act(() => (watched ? markMovieWatched : unmarkMovieWatched)(film as never, imdb));
      await goesOn();
    },
    /** Ticks an episode in its menu, or the film. */
    ticks: async (episode: number | null) => {
      const imdbId = episode ? series.id : imdb;
      const chosen = { imdbId, ...(episode && { episode: { season: 1, episode } }) };
      const title = (episode ? series : film) as never;
      await act(() => void setContextWatched(title, true, chosen));
      await goesOn();
    },
    /** Watches an episode to its end. */
    finishes: async (episode: number) => {
      await act(() => {
        setManualWatched(series.id, 1, episode, true);
        return syncSeriesWatchedToStremio(series as never, series.id);
      });
      await goesOn();
    },
    /** Marks a series of which nobody knows the episodes. */
    marksUnknown: async (id: string) => {
      const title = { id, type: "series", name: id };
      await act(() => syncSeriesWatchedToStremio(title as never, id));
      await settle();
    },
    /** What the player does when the film goes on after the first minute. */
    beginsFilmAgain: async () => {
      const held = library("key-anna").get(imdb);
      const state = { flaggedWatched: 0, timesWatched: 0, ...held?.state, timeOffset: 600_000 };
      const _mtime = new Date().toISOString();
      const item = { ...film, _id: imdb, _mtime, state: { ...state, flaggedWatched: 0 } };
      await act(() => {
        setMovieWatchedLocal(film.id, false);
        return cloudLibraryPut("key-anna", item as never);
      });
    },
    /** The same with the series, of which the player knows the ticks from before. */
    beginsSeriesAgain: async () => {
      const held = library("key-anna").get(series.id)!;
      const state = { ...held.state, video_id: `${series.id}:1:1`, timeOffset: 600_000 };
      const item = { ...held, _mtime: new Date().toISOString(), state };
      await act(() => cloudLibraryPut("key-anna", item as never));
    },
    clearsFilm: () => {
      const profile = captureMembershipProfile()!;
      return act(() => clearStremioTitleHistory({ id: imdb, authKey: "key-anna", profile }));
    },
    /** What the app does every minute, whoever is there. */
    sendsPlaces: () => act(flushWriteQueue),
    /** Anna puts both on the list of what she wants to see. */
    saves: async () => {
      await act(() => saveStremioBookmark("key-anna", series.id, series));
      await act(() => saveStremioBookmark("key-anna", imdb, film));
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
    onAPhone: async (name: Person, ...ticked: string[]) => {
      const ticks = await encodeWatchedEpisodes(new Set(ticked), videos as never);
      const [, upTo, bits] = /^(.*:)(.*)$/.exec(ticks!)!;
      // Its app packs them in another way than Harbor.
      const packed = deflateSync(inflateSync(Buffer.from(bits, "base64")), { level: 0 });
      const watched = upTo + packed.toString("base64");
      const _mtime = new Date(Date.now() + 1_000).toISOString();
      const state = { watched, lastWatched: _mtime };
      library(`key-${name}`).set(series.id, { ...series, _id: series.id, _mtime, state });
    },
    /** There somebody has begun the series again. The ticks of the first time are still there. */
    playsOnAPhone: (name: Person, episode: number) => {
      const held = library(`key-${name}`).get(series.id)!;
      const _mtime = new Date(Date.now() + 1_000).toISOString();
      const state = { ...held.state, video_id: `${series.id}:1:${episode}`, timeOffset: 1_000 };
      library(`key-${name}`).set(series.id, { ...held, _mtime, state });
    },
    filmOnAPhone: (name: Person, state: Item["state"]) => {
      const _mtime = new Date(Date.now() + 1_000).toISOString();
      library(`key-${name}`).set(imdb, { ...film, _id: imdb, _mtime, state });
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
      return [[...ticked].sort(), !!held.get(imdb)?.state.flaggedWatched];
    },
    filmOf: (name: Person) => library(`key-${name}`).get(imdb)!.state,
    /** When both were watched last, for the account. */
    watchedAt: (name: Person) =>
      [series.id, imdb].map((id) =>
        Date.parse(library(`key-${name}`).get(id)?.state.lastWatched ?? ""),
      ),
  };
}

for (const last of [true, false])
  test(`a season that is pressed twice in a hurry ends ${last ? "watched" : "unwatched"}, here and in the account`, async (t) => {
    const house = await home(t);
    await house.marksSeason(last);
    house.services.slow = stremio;
    await house.marksSeason(!last);
    await house.marksSeason(last);
    await house.answers();
    assert.deepEqual(house.here()[0], last ? ALL : []);
    assert.deepEqual((await house.inAccount("anna"))[0], last ? ALL : []);
  });

test("who changes their mind while the connection goes has the last word", async (t) => {
  const house = await home(t);
  house.services.slow = stremio;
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

test("what is looked up for an older mark does not undo a newer one", async (t) => {
  const house = await home(t, { byAddons: true, list: "its own", unknown: true });
  house.services.silent = stremio;
  await house.marksSeason(true);
  house.services.silent = nothing;
  house.services.slow = episodes;
  await house.isBackOnline();
  await house.marksSeason(false);
  await house.answers();
  assert.deepEqual((await house.inAccount("anna"))[0], []);
});

test("nor does it matter that somebody else is chosen while the episodes are looked up", async (t) => {
  const house = await home(t, { unknown: true });
  house.services.slow = episodes;
  await house.marksSeason(true);
  await house.opens("ben");
  await house.answers();
  assert.deepEqual(await house.inAccount("anna"), [ALL, false]);
  assert.deepEqual(await house.inAccount("ben"), [[], false]);
});

test("the list of the page is enough when it counts as Stremio does", async (t) => {
  const house = await home(t, { list: "its own", unknown: true });
  house.services.silent = episodes;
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
  const own = house.services.episodes;
  house.services.episodes = house.others;
  await house.marksSeason(true);
  assert.equal(house.services.writes, 0);
  house.services.episodes = own;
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
  ["nobody tells the episodes", episodes, true],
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
  house.services.slow = stremio;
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

test("and is asked for only now and then", async (t) => {
  const house = await home(t);
  house.spoils("anna");
  await house.marksSeason(true);
  house.services.asked = 0;
  await later(3_600, 60);
  assert.ok(house.services.asked < 20, `${house.services.asked} questions in an hour`);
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
  house.services.slow = stremio;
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
  house.services.slow = stremio;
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

const marked = [
  ["an episode", 3, [["1:3"], false]],
  ["a film", null, [[], true]],
] as const;
for (const [what, episode, expected] of marked)
  test(`${what} that is ticked in its menu gets there although Harbor is closed while Trakt takes its time`, async (t) => {
    const house = await home(t, { onTrakt: true });
    house.services.slow = trakt;
    await house.ticks(episode);
    assert.deepEqual(await house.inAccount("anna"), [[], false]);
    await house.restarts();
    assert.deepEqual(await house.inAccount("anna"), expected);
  });

test("what waits already still does when one episode more is ticked in its menu", async (t) => {
  const house = await home(t);
  await house.marksSeason(true);
  house.services.silent = everything;
  await house.marksSeason(false);
  house.services.silent = nothing;
  await house.ticks(2);
  await later(SOON);
  assert.deepEqual(house.here()[0], ["1:2"]);
  assert.deepEqual((await house.inAccount("anna"))[0], ["1:2"]);
});

/** Anna has seen it all, there and here, and takes it back while nothing answers. */
async function takesBack(t: TestContext) {
  const house = await home(t);
  await house.marksSeason(true);
  await house.marksFilm(true);
  assert.deepEqual(await house.inAccount("anna"), [ALL, true]);
  house.services.silent = everything;
  await later(5);
  await house.marksSeason(false);
  await house.marksFilm(false);
  await later(5);
  return house;
}

test("what is taken back without a connection does not come back from the account", async (t) => {
  const house = await takesBack(t);
  house.services.silent = nothing;
  await house.arrives();
  assert.deepEqual(house.here(), [[], false]);
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [[], false]);
});

test("nor when Harbor itself changes the title in the account before that is sent", async (t) => {
  const house = await takesBack(t);
  house.services.silent = nothing;
  await house.saves();
  await later(SOON);
  await house.arrives();
  assert.deepEqual(await house.inAccount("anna"), [[], false]);
  assert.deepEqual(house.here(), [[], false]);
});

test("nor when one episode is ticked again after that", async (t) => {
  const house = await takesBack(t);
  house.services.silent = nothing;
  await house.saves();
  house.services.silent = everything;
  await later(5);
  await house.ticks(2);
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual((await house.inAccount("anna"))[0], ["1:2"]);
});

test("but what was watched on a phone since then stays watched, there and here", async (t) => {
  const house = await takesBack(t);
  await house.onAPhone("anna", "1:1", "1:2");
  house.filmOnAPhone("anna", { flaggedWatched: 1, timesWatched: 3 });
  house.services.silent = nothing;
  await later(SOON);
  await house.arrives();
  assert.deepEqual(await house.inAccount("anna"), [["1:1", "1:2"], true]);
  assert.equal(house.filmOf("anna").timesWatched, 3);
  assert.deepEqual(house.here(), [["1:1", "1:2"], true]);
});

test("also when one episode more is watched here before that is sent", async (t) => {
  const house = await takesBack(t);
  await house.onAPhone("anna", "1:1", "1:2");
  await later(5);
  house.services.silent = nothing;
  await house.finishes(3);
  assert.deepEqual((await house.inAccount("anna"))[0], ["1:1", "1:2", "1:3"]);
});

for (const since of ["", "is saved here", "is begun here as well"])
  test(`a series that is begun again on a phone meanwhile is watched up to there${since && `, also when it ${since}`}`, async (t) => {
    const house = await takesBack(t);
    house.playsOnAPhone("anna", 2);
    await later(5);
    if (since === "is begun here as well") await house.beginsSeriesAgain();
    house.services.silent = nothing;
    if (since === "is saved here") await house.saves();
    await later(SOON);
    await house.arrives();
    assert.deepEqual((await house.inAccount("anna"))[0], ["1:1", "1:2"]);
    assert.deepEqual(house.here()[0], ["1:1", "1:2"]);
  });

test("what is taken back and begun again stays so when its place gets there while somebody else is there", async (t) => {
  const house = await takesBack(t);
  await house.beginsFilmAgain();
  await house.opens("ben");
  house.services.silent = nothing;
  await house.sendsPlaces();
  await house.opens("anna");
  await later(SOON);
  const { flaggedWatched, timesWatched, timeOffset } = house.filmOf("anna");
  assert.deepEqual([flaggedWatched, timesWatched, timeOffset], [0, 0, 600_000]);
});

test("nor does it matter that something of the same title waits for somebody else with this account", async (t) => {
  const house = await takesBack(t);
  house.services.silent = nothing;
  await house.saves();
  await house.opens("ben");
  await house.signsIn("anna");
  house.services.silent = everything;
  await house.marksSeason(false);
  await house.opens("anna");
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [[], false]);
});

for (const refused of [0, 1])
  test(`a place that waits is not lost when the title is marked before it gets there${refused ? ", also when Stremio does not take it at first" : ""}`, async (t) => {
    const house = await home(t);
    house.services.silent = everything;
    await house.beginsFilmAgain();
    await later(5);
    let refusals = refused;
    house.services.silent = (address) => address.endsWith("/datastorePut") && refusals-- > 0;
    await house.marksFilm(true);
    await later(SOON);
    await house.sendsPlaces();
    const { flaggedWatched, timesWatched, timeOffset } = house.filmOf("anna");
    assert.deepEqual([flaggedWatched, timesWatched, timeOffset], [1, 1, 600_000]);
  });

test("a film that somebody left half-way counts as watched once it is marked", async (t) => {
  const house = await home(t);
  house.filmOnAPhone("anna", { flaggedWatched: 0, timesWatched: 0, timeOffset: 300_000 });
  house.services.silent = everything;
  await later(5);
  await house.marksFilm(true);
  house.services.silent = nothing;
  await later(SOON);
  const { flaggedWatched, timesWatched, timeOffset } = house.filmOf("anna");
  assert.deepEqual([flaggedWatched, timesWatched, timeOffset], [1, 1, 300_000]);
});

test("a film that is only saved on a phone after it was marked here is watched there too", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.marksFilm(true);
  house.filmOnAPhone("anna", { flaggedWatched: 0, timesWatched: 0, timeOffset: 0 });
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [[], true]);
});

test("a film whose history is cleared is not marked again by what waited", async (t) => {
  const house = await home(t);
  await house.marksFilm(true);
  house.services.silent = everything;
  await house.marksFilm(true);
  house.services.silent = nothing;
  await house.clearsFilm();
  await later(SOON);
  assert.deepEqual(await house.inAccount("anna"), [[], false]);
  assert.equal(house.filmOf("anna").timesWatched, 0);
});

for (const watched of [true, false])
  test(`a backup from when something waited ${watched ? "marks nothing again that was taken back" : "takes nothing back that was marked"} in the account since`, async (t) => {
    const house = watched ? await home(t) : await takesBack(t);
    house.services.silent = everything;
    await house.marksSeason(watched);
    await house.marksFilm(watched);
    const backup = await buildBackup();
    house.services.silent = nothing;
    await later(SOON);
    await house.marksSeason(!watched);
    await house.marksFilm(!watched);
    await act(() => applyBackup(backup));
    await house.restarts();
    await later(SOON);
    assert.deepEqual(await house.inAccount("anna"), watched ? [[], false] : [ALL, true]);
  });

test("a question that is never answered does not hold up what waits for good", async (t) => {
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(), ms);
    return limit.signal;
  });
  const house = await home(t);
  house.services.silent = everything;
  await house.marksFilm(true);
  house.services.silent = nothing;
  house.services.never = stremio;
  await house.isBackOnline();
  house.services.never = nothing;
  await later(5 * SOON, 5);
  assert.deepEqual(await house.inAccount("anna"), [[], true]);
});

for (const [waits, byTmdb] of [
  [false, false],
  [true, false],
  [true, true],
])
  test(`a film ${byTmdb ? "from TMDB " : ""}that is begun again before its mark is sent counts as seen and keeps its place${waits ? ", which waits too" : ""}`, async (t) => {
    for (const seen of [0, 2]) {
      const house = await home(t, { byTmdb });
      if (seen) house.filmOnAPhone("anna", { flaggedWatched: 1, timesWatched: seen });
      await house.arrives();
      house.services.silent = everything;
      await later(5);
      await house.marksFilm(true);
      await later(5);
      if (!waits) house.services.silent = nothing;
      await house.beginsFilmAgain();
      house.services.silent = nothing;
      await later(SOON);
      const { flaggedWatched, timesWatched, timeOffset } = house.filmOf("anna");
      assert.deepEqual([flaggedWatched, timesWatched, timeOffset], [0, seen || 1, 600_000]);
    }
  });

test("a film that goes on on a phone after it was marked here keeps its place there", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.marksFilm(true);
  house.filmOnAPhone("anna", { flaggedWatched: 0, timesWatched: 0, timeOffset: 300_000 });
  house.services.silent = nothing;
  await later(SOON);
  const { flaggedWatched, timesWatched, timeOffset } = house.filmOf("anna");
  assert.deepEqual([flaggedWatched, timesWatched, timeOffset], [0, 1, 300_000]);
});

test("a mark that came from the account does not go back there after a phone has taken it away", async (t) => {
  const house = await home(t);
  await house.onAPhone("anna", "1:1", "1:2");
  await house.arrives();
  house.services.silent = everything;
  await house.ticks(3);
  await house.onAPhone("anna", "1:2");
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual((await house.inAccount("anna"))[0], ["1:2", "1:3"]);
});

test("a mark that gets there later says when it was made", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  const made = Date.now();
  await house.marksSeason(true);
  await house.marksFilm(true);
  await later(3_600, 5);
  house.services.silent = nothing;
  await house.isBackOnline();
  assert.deepEqual(await house.inAccount("anna"), [ALL, true]);
  for (const at of house.watchedAt("anna")) assert.ok(at - made < 60_000);
});

test("and does not hide that the series was watched on a phone since", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  await house.ticks(3);
  await later(60);
  await house.onAPhone("anna", "1:1");
  const [there] = house.watchedAt("anna");
  house.services.silent = nothing;
  await later(SOON);
  assert.deepEqual((await house.inAccount("anna"))[0], ["1:1", "1:3"]);
  assert.equal(house.watchedAt("anna")[0], there);
});

test("a mark that the account has already is not written again, however it is packed", async (t) => {
  const house = await home(t);
  await house.onAPhone("anna", "1:1");
  await house.ticks(1);
  assert.equal(house.services.writes, 0);
});

test("an account that took the marks, although its answer got lost, is not written again", async (t) => {
  const house = await home(t);
  house.services.answersGetLost = true;
  await house.marksSeason(true);
  await house.marksFilm(true);
  assert.deepEqual(await house.inAccount("anna"), [ALL, true]);
  house.services.answersGetLost = false;
  await later(SOON);
  assert.equal(house.services.writes, 2);
});

test("a title that was marked last does not wait for older ones that never get there", async (t) => {
  const house = await home(t);
  house.services.silent = everything;
  for (let title = 1; title <= 9; title += 1) await house.marksUnknown(`tt98000${title}`);
  await house.marksFilm(true);
  house.services.silent = nothing;
  await house.isBackOnline();
  assert.deepEqual(await house.inAccount("anna"), [[], true]);
});

test("marks that arrive from the account are not sent back to it", async (t) => {
  const house = await home(t);
  await house.onAPhone("anna", "1:1", "1:2");
  await house.arrives();
  assert.deepEqual(house.here(), [["1:1", "1:2"], false]);
  await later(SOON);
  assert.equal(house.services.writes, 0);
});
