import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { useEffect, type ReactNode } from "react";
import { json } from "./helpers/flaky-service.ts";
import { openWithNuvio } from "./helpers/harbor-page.tsx";
import { nuvioFamily } from "./helpers/nuvio-family.ts";
import { act } from "./helpers/picker-dom.tsx";
import { later, settle } from "./helpers/window-keys.tsx";

const { isManuallyWatched } = await import("@/lib/manual-watched");
const { markMetaWatched } = await import("@/lib/mark-watched");
const { setContextWatched, setContextWatchlist } = await import("@/lib/media-context-actions");
const { captureMembershipProfile, isMembershipProfileCurrent, isSharedProfileCurrent } =
  await import("@/lib/membership-operations");
const { setActiveNuvioProfile } = await import("@/lib/nuvio/nuvio-profiles");
const { startNuvioMutationRetry } = await import("@/lib/nuvio/nuvio-sync");
const trakt = await import("@/lib/trakt/session");

/** What Harbor sends what waits with. */
function Post() {
  useEffect(startNuvioMutationRetry, []);
  return null;
}

/** Trakt takes what it is sent. */
const added = { episodes: 2, shows: 1 };
const EPISODES = ["_s1e1", "_s1e2"];
let titles = 0;

/**
 * Two people share one Nuvio account, and One is there. What is asked at an address that is `slow`
 * is answered just as Two is chosen.
 */
async function atOnes(t: TestContext, slow: RegExp, part: ReactNode = <Post />) {
  titles += 1;
  const series = { id: `tt770000${titles}`, type: "series" as const, name: "A series" };
  const videos = [1, 2].map((episode) => ({
    id: `${series.id}:1:${episode}`,
    season: 1,
    episode,
    released: "2020-01-01T00:00:00.000Z",
  }));
  const waiting: (() => void)[] = [];
  let held = true;
  const { family, unmount } = await openWithNuvio(part, () => {
    const family = nuvioFamily();
    const nuvio = globalThis.fetch;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const address = String(input);
      if (held && slow.test(address)) await new Promise<void>((done) => waiting.push(done));
      if (address.endsWith(`/meta/series/${series.id}.json`))
        return json({ meta: { ...series, videos } });
      if (address.includes("trakt")) return init?.body ? json({ added }) : json([]);
      return nuvio(input, init);
    }) as typeof fetch;
    return family;
  });
  const createdAt = Math.floor(Date.now() / 1000);
  const session = { accessToken: "made-up", refreshToken: "made-up", createdAt };
  await act(() => trakt.setSession({ ...session, expiresIn: 90 * 24 * 3600, username: null }));
  t.after(async () => {
    await act(() => trakt.setSession(null));
    await unmount();
  });
  await settle();
  return {
    family,
    series,
    /** Both parts of the series, as the account names them. */
    parts: EPISODES.map((episode) => series.id + episode),
    waits: () => waiting.length,
    /** Which parts this PC shows as seen to the one who is there. */
    ticked: () => [1, 2].filter((episode) => isManuallyWatched(series.id, 1, episode)),
    choosesTwo: async () => {
      await act(() => {
        setActiveNuvioProfile(2, { unlocked: true });
        held = false;
        for (const answer of waiting.splice(0)) answer();
      });
      await settle(600);
    },
    /** The account gets what waits for somebody as soon as they are there again. */
    oneIsBack: async () => {
      await act(() => setActiveNuvioProfile(1, { unlocked: true }));
      await later(5);
    },
  };
}

test("whoever is chosen in the same Nuvio account is another person", async (t) => {
  const home = await atOnes(t, /never/);
  const one = captureMembershipProfile();
  assert.ok(isMembershipProfileCurrent(one));
  await home.choosesTwo();
  assert.ok(!isMembershipProfileCurrent(one));
  assert.ok(isSharedProfileCurrent(one), "lists and collections are for both");
});

for (const [what, slow] of [
  ["its parts are looked up", /\/meta\/series\//],
  ["Trakt is told", /trakt/],
] as const)
  test(`a series marked as seen from its card is seen by who did it, also while ${what}`, async (t) => {
    const home = await atOnes(t, slow);
    await act(() => void markMetaWatched(home.series));
    await settle();
    assert.ok(home.waits() > 0);
    await home.choosesTwo();
    assert.deepEqual(home.ticked(), []);
    await home.oneIsBack();
    assert.deepEqual(home.family.of(1).watched, home.parts);
    assert.deepEqual(home.family.of(2).watched, []);
    assert.deepEqual(home.ticked(), [1, 2]);
  });

test("so is one that is marked in its menu", async (t) => {
  const home = await atOnes(t, /trakt/);
  let done: Awaited<ReturnType<typeof setContextWatched>> | null = null;
  await act(() => void setContextWatched(home.series, true).then((result) => (done = result)));
  await settle();
  assert.ok(home.waits() > 0);
  await home.choosesTwo();
  assert.deepEqual(home.ticked(), []);
  await home.oneIsBack();
  assert.deepEqual(home.family.of(1).watched, home.parts);
  assert.deepEqual(home.family.of(2).watched, []);
  assert.deepEqual([...new Set(done!.outcomes.map(({ status }) => status))], ["updated"]);
});

test("nothing is marked for the one who is chosen while the menu looks the parts up", async (t) => {
  const home = await atOnes(t, /\/meta\/series\//);
  let said = "";
  await act(
    () => void setContextWatched(home.series, true).catch(({ message }) => (said = message)),
  );
  await settle();
  await home.choosesTwo();
  assert.ok(said);
  assert.deepEqual(home.ticked(), []);
  assert.deepEqual([home.family.of(1).watched, home.family.of(2).watched], [[], []]);
});

test("a title that is saved in the menu is in the list of who saved it", async (t) => {
  const home = await atOnes(t, /trakt/);
  await act(() => void setContextWatchlist(home.series, true));
  await settle();
  assert.ok(home.waits() > 0);
  await home.choosesTwo();
  assert.deepEqual([home.family.listed(1), home.family.listed(2)], [[home.series.id], []]);
});
