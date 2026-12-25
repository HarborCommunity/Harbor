import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { useState } from "react";
import { json } from "./helpers/flaky-service.ts";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { act } from "./helpers/picker-dom.tsx";
import { settle } from "./helpers/window-keys.tsx";

const { useAuth } = await import("@/lib/auth");
const { setManualWatched } = await import("@/lib/manual-watched");
const { useProfiles } = await import("@/lib/profiles");
const { syncSeriesWatchedToStremio } = await import("@/lib/stremio-episode-watched");
const { stremioSessionKey } = await import("@/lib/stremio-session");
const { decodeWatchedEpisodes } = await import("@/lib/stremio-watched");
const { useStremioSync } = await import("@/views/player/hooks/use-stremio-sync");

type Item = { _id: string; state: { watched: string | null } };
type Person = "anna" | "ben";
/** Something that happens in the house while a service takes its time to answer. */
type Meanwhile = () => Promise<unknown>;

let series = 0;

/** Anna and Ben each have a Stremio account of their own, and both watch the same series. */
async function home(t: TestContext) {
  series += 1;
  const id = `tt900000${series}`;
  const videos = [1, 2, 3, 4].map((episode) => ({
    id: `${id}:1:${episode}`,
    name: `Episode ${episode}`,
    season: 1,
    episode,
    released: `2020-01-0${episode}T00:00:00.000Z`,
  }));
  const meta = { id, type: "series" as const, name: "A series" };
  const accounts = new Map<string, Map<string, Item>>();
  const library = (person: string) => {
    const key = `key-${person}`;
    if (!accounts.has(key)) accounts.set(key, new Map());
    return accounts.get(key)!;
  };
  let slow: { address: string; meanwhile: Meanwhile; answers: (() => void)[] } | null = null;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const address = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (slow && address.includes(slow.address))
      await new Promise<void>((answer) => slow!.answers.push(answer));
    if (address.includes(`/meta/series/${id}.json`)) return json({ meta: { ...meta, videos } });
    if (address.endsWith("/login")) {
      const _id = body.email.split("@")[0];
      return json({ result: { authKey: `key-${_id}`, user: { _id, email: body.email } } });
    }
    const held = accounts.get(body.authKey) ?? library(String(body.authKey).slice(4));
    if (address.endsWith("/datastorePut")) {
      for (const item of body.changes) held.set(item._id, item);
      return json({ result: { success: true } });
    }
    if (address.endsWith("/datastoreGet"))
      return json({ result: [...held.values()].filter((item) => body.ids?.includes(item._id)) });
    return json({ result: [] });
  }) as typeof fetch;

  let now!: { auth: ReturnType<typeof useAuth>; profiles: ReturnType<typeof useProfiles> };
  let watch!: (status: "loading" | "playing" | null) => void;
  function Player({ status }: { status: "loading" | "playing" }) {
    const src = {
      url: "file",
      meta,
      episode: { season: 1, episode: 4, imdbSeason: 1, imdbEpisode: 4 },
    };
    const at = status === "playing" ? 600 : 0;
    useStremioSync({
      src: src as never,
      snap: { status, positionSec: at, durationSec: at && 3_000 } as never,
      authKey: useAuth().authKey,
      resolvedImdbId: id,
      resolvedImdbVerified: true,
      resolutionSettled: true,
    });
    return null;
  }
  function House() {
    now = { auth: useAuth(), profiles: useProfiles() };
    const [status, setStatus] = useState<"loading" | "playing" | null>(null);
    watch = setStatus;
    return status && <Player status={status} />;
  }
  const ids = { anna: `p-anna-${series}`, ben: `p-ben-${series}` };
  const view = await openHarbor(<House />, () => {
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

  /** Lets the page go on until `is` holds; packing the marks takes real time. */
  const until = async (is: () => boolean) => {
    while (!is()) {
      await settle();
      if (!slow?.answers.length) continue;
      const { meanwhile, answers } = slow;
      await meanwhile();
      slow = null;
      for (const answer of answers) answer();
    }
  };
  return {
    opens: async (name: Person) => {
      await act(() => void now.profiles.selectProfile(ids[name]));
      await settle();
    },
    signsIn: async (name: string) => {
      await act(() => now.auth.signIn(`${name}@home.example`, "made up"));
      await settle();
    },
    /** The one who is there ticks an episode; the account hears of it when `sent` is awaited. */
    ticks: (episode: number) => act(() => setManualWatched(id, 1, episode, true)),
    sent: async (at?: "/meta/" | "/datastorePut", meanwhile?: Meanwhile) => {
      if (at && meanwhile) slow = { address: at, meanwhile, answers: [] };
      let over = false;
      const sending = syncSeriesWatchedToStremio(meta as never, id).finally(() => (over = true));
      await until(() => over);
      assert.ok(await sending);
    },
    /** The one who is there watches ten minutes of the last episode. */
    plays: async (name: string, meanwhile?: Meanwhile) => {
      for (const status of ["loading", "playing", null] as const) {
        // What was played is saved when the player closes.
        if (!status && meanwhile) slow = { address: "/datastoreGet", meanwhile, answers: [] };
        await act(() => watch(status));
        await settle();
      }
      await until(() => library(name).has(id));
    },
    ticked: async (name: string) => [
      ...(await decodeWatchedEpisodes(library(name).get(id)?.state.watched, videos as never)),
    ],
  };
}

test("who plays a series does not get the episodes that somebody else has ticked", async (t) => {
  const house = await home(t);
  await house.ticks(1);
  await house.sent();
  assert.deepEqual(await house.ticked("anna"), ["1:1"]);

  await house.opens("ben");
  await house.plays("ben");
  assert.deepEqual(await house.ticked("ben"), []);
});

test("nor does another account of the same person", async (t) => {
  const house = await home(t);
  await house.ticks(1);
  await house.sent();
  await house.signsIn("second");
  await house.plays("second");
  assert.deepEqual(await house.ticked("second"), []);
});

test("episodes that are sent while somebody else is opened are those of the one who began", async (t) => {
  const house = await home(t);
  await house.opens("ben");
  await house.ticks(3);
  await house.opens("anna");
  await house.ticks(1);
  await house.sent("/meta/", () => house.opens("ben"));
  assert.deepEqual(await house.ticked("anna"), ["1:1"]);
  assert.deepEqual(await house.ticked("ben"), []);
});

test("another tick that comes meanwhile is sent along", async (t) => {
  const house = await home(t);
  await house.ticks(1);
  await house.sent("/meta/", async () => house.ticks(2));
  assert.deepEqual(await house.ticked("anna"), ["1:1", "1:2"]);
});

test("who plays a series does not send the episodes of the one who is opened by then", async (t) => {
  const house = await home(t);
  await house.opens("ben");
  await house.ticks(3);
  await house.sent();
  await house.opens("anna");
  await house.plays("anna", () => house.opens("ben"));
  assert.deepEqual(await house.ticked("anna"), []);
});

test("an answer that comes late is not kept for the one who is there by then", async (t) => {
  const house = await home(t);
  await house.ticks(1);
  await house.sent("/datastorePut", () => house.opens("ben"));
  assert.deepEqual(await house.ticked("anna"), ["1:1"]);

  await house.plays("ben");
  assert.deepEqual(await house.ticked("ben"), []);
});

test("nor is it kept for another account of the same person", async (t) => {
  const house = await home(t);
  await house.ticks(1);
  await house.sent("/datastorePut", () => house.signsIn("second"));
  assert.deepEqual(await house.ticked("anna"), ["1:1"]);

  await house.plays("second");
  assert.deepEqual(await house.ticked("second"), []);
});
