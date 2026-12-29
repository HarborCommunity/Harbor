import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import "./helpers/window-keys.tsx";

// Before a number is written into somebody's list, the account is asked what stands there. An answer that
// does not say it must not be taken for "nothing yet": a finished show would stand at episode 3 again.
const ME = "p_a1_b1";
localStorage.setItem(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: ME, profiles: [{ id: ME, name: "Robin", isPrimary: true }] }),
);
const mal = await import("@/lib/mal/sync");
const anilist = await import("@/lib/anilist/sync");
const { pushMalManga } = await import("@/lib/manga/tracking-mal");
const { pushAnilistManga } = await import("@/lib/manga/tracking-anilist");
const { saveEBookTracking } = await import("@/lib/ebook/tracking");
const LATER = Date.now() + 864e5;
const signIn = { accessToken: "made-up", createdAt: 1, expiresAt: LATER, userName: "Robin" };
(await import("@/lib/mal/session")).setSession({ ...signIn, refreshToken: "made-up" });
(await import("@/lib/anilist/session")).setSession({ ...signIn, userId: 7 });

/** The account gives this answer to every question, and says yes to whatever is written. */
function account(t: TestContext, answer: unknown) {
  const written: object[] = [];
  const own = globalThis.fetch;
  t.after(() => void (globalThis.fetch = own));
  globalThis.fetch = (async (_: string, { method, body }: RequestInit = {}) => {
    const said = String(body ?? "");
    if (method === "PATCH") {
      const fields = Object.fromEntries(new URLSearchParams(said));
      written.push(fields);
      return Response.json({ num_episodes_watched: 3, num_chapters_read: 3, ...fields });
    }
    if (/mutation/.test(said)) {
      const { variables } = JSON.parse(said);
      written.push(variables);
      return Response.json({ data: { SaveMediaListEntry: { id: 1, ...variables } } });
    }
    return Response.json(answer);
  }) as typeof fetch;
  return written;
}
let id = 100;

const MAL_ODD = [null, {}, [], 5, { id: 7, title: "One" }];
for (const answer of MAL_ODD)
  test(`MyAnimeList says ${JSON.stringify(answer)}: nothing is written`, async (t) => {
    const written = account(t, answer);
    await mal.syncMalProgress(`mal:${++id}`, 3, "One");
    await mal.markMalWatching(`mal:${id}`, "One");
    const { result } = await pushMalManga("One", 3, String(id));
    assert.deepEqual([written, result], [[], "error"]);
  });

test("MyAnimeList has it in no list: that is an answer", async (t) => {
  const written = account(t, { id: 7, num_episodes: 12, num_chapters: 40 });
  await mal.syncMalProgress(`mal:${++id}`, 3, "One");
  await pushMalManga("One", 3, String(id));
  assert.deepEqual(written, [
    { num_watched_episodes: "3", status: "watching" },
    { num_chapters_read: "3", status: "reading" },
  ]);
});

const ANILIST_ODD = [
  null,
  {},
  { data: {} },
  { data: { Media: null } },
  { data: { Media: { id: 7 } } },
];
for (const answer of ANILIST_ODD)
  test(`AniList says ${JSON.stringify(answer)}: nothing is written`, async (t) => {
    const written = account(t, answer);
    await anilist.syncAnimeProgress(`anilist:${++id}`, 3, "One");
    await anilist.markAnimeWatching(`anilist:${id}`, "One");
    await pushAnilistManga("One", 3, String(id));
    assert.deepEqual(written, []);
  });

test("AniList has it in no list: that is an answer", async (t) => {
  const Media = { id: 7, episodes: 12, chapters: 40, mediaListEntry: null };
  const written = account(t, { data: { Media } });
  await anilist.syncAnimeProgress(`anilist:${++id}`, 3, "One");
  await pushAnilistManga("One", 3, String(id));
  assert.deepEqual(written, [
    { mediaId: id, progress: 3, status: "CURRENT" },
    { mediaId: id, progress: 3, status: "CURRENT" },
  ]);
});

test("AniList does not say it of the part that the episode belongs to: nothing is written", async (t) => {
  const part = { id: 7, episodes: 12, status: "FINISHED" };
  const edges = [{ relationType: "SEQUEL", node: { ...part, id: 8 } }];
  const mediaListEntry = { id: 1, progress: 12, status: "CURRENT" };
  const written = account(t, {
    data: { Media: { ...part, mediaListEntry, relations: { edges } } },
  });
  await anilist.syncAnimeProgress(`anilist:${++id}`, 14, "One");
  assert.deepEqual(written, []);
});

test("a book marked as read before the account was heard: no place is sent that nobody has said", async (t) => {
  const written = account(t, { data: { Media: { mediaListEntry: null } } });
  const book = { id: "anilist:9", anilistId: 9, title: "One" } as never;
  await saveEBookTracking(book, { status: "COMPLETED" });
  assert.deepEqual(written, [{ mediaId: 9, status: "COMPLETED" }]);
  // Now the account has said where one is.
  await saveEBookTracking(book, { status: "CURRENT", progress: 4 });
  assert.deepEqual(written[1], { mediaId: 9, status: "CURRENT", progress: 4 });
});
