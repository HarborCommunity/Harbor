import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

const ACCOUNT = "11111111-2222-4333-8444-555555555555";
const OTHER_ACCOUNT = "99999999-8888-4777-8666-555555555555";

const profile = (place: number, id = `p${place}`) => ({
  id,
  user_id: ACCOUNT,
  profile_index: place,
  name: `${place}`,
  uses_primary_addons: false,
});
const searches = (place: number) => `harbor.search.recent.nuvio-${place}`;
const settled = () => new Promise((done) => setTimeout(done, 20));

/** Harbor's own modules in a page of their own; the cloud knows the profiles and the add-ons of 2. */
async function nuvio() {
  const { window } = new JSDOM("", { url: "http://localhost/" });
  const here = () =>
    JSON.parse(localStorage.getItem("harbor.nuvio.state.v1")!).profiles as unknown[];
  const cloud = {
    roster: here,
    addons: [{ url: "https://addon.test/manifest.json", name: "Theirs" }],
  };
  Object.assign(globalThis, {
    window,
    localStorage: window.localStorage,
    sessionStorage: window.sessionStorage,
    CustomEvent: window.CustomEvent,
    StorageEvent: window.StorageEvent,
    fetch: async (url: string) => {
      const asks = (path: string) => String(url).includes(path);
      const answer = asks("sync_pull_profiles")
        ? cloud.roster()
        : asks("/addons?profile_id=eq.2")
          ? cloud.addons
          : [];
      return Response.json(answer, { headers: { "Content-Range": "*/0" } });
    },
  });
  localStorage.setItem("harbor.account-provider", "nuvio");
  const client = await import("../src/lib/nuvio/nuvio-client.ts");
  client.saveNuvioState({
    session: {
      access_token: "token",
      refresh_token: "refresh",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      token_type: "bearer",
      user: { id: ACCOUNT },
    },
    profiles: [profile(1), profile(2)],
    activeProfileIndex: 2,
    lastSyncedAt: Date.now(),
  } as never);
  return {
    here,
    cloud,
    client,
    sync: await import("../src/lib/nuvio/nuvio-sync.ts"),
    profiles: await import("../src/lib/nuvio/nuvio-profiles.ts"),
    films: await import("../src/lib/movie-watched.ts"),
    flags: await import("../src/lib/watched-flag.ts"),
    episodes: await import("../src/lib/manual-watched.ts"),
    going: await import("../src/lib/local-cw.ts"),
    resume: await import("../src/lib/resume.ts"),
    queue: await import("../src/lib/queue.ts"),
  };
}

const harbor = nuvio();

/** Asks the cloud for the profiles while 2 is open; `meanwhile` is who is here when it answers. */
async function pull(now: unknown[], answer: unknown[], meanwhile = now) {
  const { here, cloud, client, profiles } = await harbor;
  const have = (roster: unknown[]) =>
    client.saveNuvioState({ ...client.loadNuvioState(), profiles: roster } as never);
  client.saveNuvioState({ ...client.loadNuvioState(), activeProfileIndex: 2 });
  have(now);
  for (const place of [1, 2]) localStorage.setItem(searches(place), "[]");
  let addonsRead = 0;
  const hear = () => (addonsRead += 1);
  window.addEventListener("harbor:nuvio-addons-changed", hear);
  cloud.roster = () => (have(meanwhile), answer);
  await profiles.pullNuvioProfiles();
  await settled();
  cloud.roster = here;
  window.removeEventListener("harbor:nuvio-addons-changed", hear);
  return { kept: [1, 2].filter((place) => localStorage.getItem(searches(place))), addonsRead };
}

test("who gets the place of a removed Nuvio profile begins with nothing", async () => {
  const { cloud, sync, profiles, films, flags, episodes, going, resume, queue } = await harbor;
  const use = () => {
    films.setMovieWatchedLocal("tt1", true);
    flags.setWatchedFlag("tt2", true);
    episodes.setManualWatched("tt3", 1, 1, true);
    going.saveLocalCw({
      id: "tt4",
      type: "movie",
      name: "Four",
      positionMs: 1e5,
      durationMs: 9e6,
      t: Date.now(),
    } as never);
    resume.saveResumeMs("tt5", 1e5, undefined, undefined, undefined, 0.5, "nuvio", "default");
    queue.queueAdd({ id: "tt6", type: "movie", name: "Six" } as never);
  };
  const seen = () =>
    [
      films.isMovieWatchedLocal("tt1") && "film",
      flags.isWatchedFlagged("tt2") && "flag",
      episodes.isManuallyWatched("tt3", 1, 1) && "episode",
      going.listLocalCw().length > 0 && "going on",
      resume.readResumeEntry("tt5") && "place",
      queue.getQueueStartItem() && "queue",
    ].filter(Boolean);
  const all = ["film", "flag", "episode", "going on", "place", "queue"];

  use();
  assert.equal((await sync.fetchNuvioAddons(2)).length, 1);
  profiles.setActiveNuvioProfile(1);
  use();
  localStorage.setItem(searches(1), '["heat"]');
  localStorage.setItem(searches(2), '["a gift for One"]');
  const elsewhere = `harbor.moviewatched.nuvio.v2.${OTHER_ACCOUNT}.slot.2`;
  localStorage.setItem(elsewhere, '["tt1"]');

  await profiles.deleteNuvioProfile(2);
  cloud.addons = [];
  assert.equal(localStorage.getItem(searches(2)), null);
  assert.deepEqual(seen(), all, "the profile that is open keeps its own");
  assert.ok(localStorage.getItem(searches(1)));
  assert.ok(localStorage.getItem(elsewhere), "nor does another account lose anything");

  localStorage.setItem(searches(2), '["left by an older Harbor"]');
  await profiles.createNuvioProfile({ name: "New" });
  assert.equal(localStorage.getItem(searches(2)), null);
  profiles.setActiveNuvioProfile(2);
  assert.deepEqual(seen(), []);
  assert.deepEqual(await sync.fetchNuvioAddons(2), []);

  use();
  await profiles.deleteNuvioProfile(2);
  assert.equal(profiles.getActiveNuvioProfile()?.profile_index, 1);
  assert.deepEqual(seen(), all, "the profile that opens instead has its own");
  await profiles.createNuvioProfile({ name: "Newer" });
  profiles.setActiveNuvioProfile(2);
  assert.deepEqual(seen(), []);
});

test("when the open Nuvio profile goes, the add-ons of the next one are read", async () => {
  const { profiles } = await harbor;
  await settled();
  let told = 0;
  window.addEventListener("harbor:nuvio-addons-changed", () => (told += 1));
  await profiles.createNuvioProfile({ name: "Third", profileIndex: 3 });
  await profiles.deleteNuvioProfile(3);
  await settled();
  assert.equal(told, 0, "another profile's add-ons are nobody's concern");
  await profiles.deleteNuvioProfile(2);
  assert.equal(profiles.getActiveNuvioProfile()?.profile_index, 1);
  await settled();
  assert.equal(told, 1);
});

test("a Nuvio profile that was removed on another device leaves nothing here either", async () => {
  const both = [profile(1), profile(2)];
  assert.deepEqual(await pull(both, [profile(1)]), { kept: [1], addonsRead: 1 });
  assert.deepEqual(await pull(both, both), { kept: [1, 2], addonsRead: 0 });
});

test("a Nuvio profile the cloud's answer cannot know keeps what it has", async () => {
  const one = [profile(1)];
  const two = [profile(1), profile(2)];
  assert.deepEqual(
    (await pull([profile(1), profile(2, "temp-2")], one)).kept,
    [1, 2],
    "on its way",
  );
  assert.deepEqual((await pull(one, one, two)).kept, [1, 2], "it came after the question");
  assert.deepEqual((await pull(two, [])).kept, [1, 2], "nobody at all is no answer");
});

test("making the first Nuvio profile takes nothing away while the others are unknown", async () => {
  const { client, profiles } = await harbor;
  client.saveNuvioState({ ...client.loadNuvioState(), profiles: [] });
  localStorage.setItem(searches(1), "[]");
  await profiles.createNuvioProfile({ name: "One", profileIndex: 1 });
  assert.ok(localStorage.getItem(searches(1)));
});
