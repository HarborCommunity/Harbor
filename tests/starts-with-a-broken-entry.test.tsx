import assert from "node:assert/strict";
import test from "node:test";
import { wholeHarbor } from "./helpers/whole-harbor.tsx";

// Something has left an entry in Harbor's own memory that Harbor does not write: another program, a
// backup, a version to come. Harbor has to start all the same, or nobody gets to the settings.

const undated = { id: "a", type: "movie", name: "One" };
const nameless = [{}, { id: "a", meta: null }];
const BROKEN: [what: string, name: string, value: unknown][] = [
  ["a title without a time in Continue Watching", "harbor.localcw.v1.one", { a: undated }],
  ["an empty entry in the queue", "harbor.queue.v2.profile.one", { items: [null] }],
  ["an entry without a title in the queue", "harbor.queue.v2.profile.one", { items: nameless }],
  ["an empty entry in the queue of an older Harbor", "harbor.queue.v1", [null]],
  ["a playlist without a name", "harbor.iptv.playlists.v1", [{}]],
  ["a playlist without an address", "harbor.iptv.playlists.v1", [{ id: "a", name: "Mine" }]],
  ["a title marked as watched that is empty", "harbor.manualwatched.meta.v1.one", { a: null }],
];
for (const [what, name, value] of BROKEN)
  test(`Harbor starts with ${what}`, async (t) => {
    const before = () => localStorage.setItem(name, JSON.stringify(value));
    await wholeHarbor(t, {}, {}, { before });
    assert.ok(document.querySelector("main"), "Home is there");
  });

test("what is whole beside a broken entry stays, also once the sign-ins are there", async () => {
  const { readPlaylists } = await import("@/lib/iptv/playlists-store");
  const { loadSecrets, secretsSettled } = await import("@/lib/secret-store");
  const mine = { id: "b", name: "Mine", url: "https://lists.example/mine.m3u" };
  const lost = { id: "c", name: "Without an address" };
  const store = (lists: unknown[]) =>
    localStorage.setItem("harbor.iptv.playlists.v1", JSON.stringify(lists));
  store([null, {}, mine, lost]);
  assert.deepEqual(readPlaylists(), [mine, { ...lost, url: "" }]);
  // They are read once more then, to put their passwords back in.
  store([{}, mine, lost]);
  await loadSecrets();
  assert.equal(secretsSettled(), true);
  assert.deepEqual(readPlaylists(), [mine, { ...lost, url: "" }]);
});
