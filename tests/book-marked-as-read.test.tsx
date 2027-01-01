import assert from "node:assert/strict";
import test from "node:test";
import { settle } from "./helpers/window-keys.tsx";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { wholePage } from "./helpers/whole-page.tsx";

// "Mark as Read" is there before AniList has said where one is. A chapter 0 that nobody has said would then
// go over the real place in the account.
const { EBookWheelMenu } = await import("@/views/ebook/ebook-wheel-menu");
const { setSession } = await import("@/lib/anilist/session");

const KEY = "harbor.ebook.tracking.v1";

/** What AniList is told when somebody marks this book as read. `stored` is what this PC knows of it. */
async function told(
  t: test.TestContext,
  counts: { chapters?: number; volumes?: number },
  stored?: object,
) {
  const written: object[] = [];
  const book = { id: "anilist:9", anilistId: 9, title: "One", source: "anilist", authors: [] };
  const target = { ebook: { ...book, ...counts }, x: 400, y: 400 } as never;
  const nothing = () => {};
  const menu = (
    <EBookWheelMenu
      target={target}
      profile="one"
      onClose={nothing}
      onOpenDetails={nothing}
      onStartReading={nothing}
    />
  );
  const view = await openHarbor(wholePage(menu), () => {
    localStorage.clear();
    if (stored) localStorage.setItem(KEY, JSON.stringify({ "anilist:9": stored }));
    const expiresAt = Date.now() + 864e5;
    setSession({ accessToken: "made-up", createdAt: 1, expiresAt, userId: 7, userName: "Robin" });
    globalThis.fetch = (async (_: string, init: RequestInit = {}) => {
      const said = String(init.body ?? "");
      if (!/mutation/.test(said)) return Response.json({ data: {} });
      const { variables } = JSON.parse(said);
      written.push(variables);
      return Response.json({ data: { SaveMediaListEntry: { id: 1, ...variables } } });
    }) as typeof fetch;
  });
  t.after(view.unmount);
  const mark = [...document.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent) === "Mark as Read",
  );
  mark!.click();
  await settle(50);
  return written;
}

test("a book without a number of chapters: only that it is read", async (t) => {
  assert.deepEqual(await told(t, {}), [{ mediaId: 9, status: "COMPLETED" }]);
});

test("a book with its numbers: those as well", async (t) => {
  assert.deepEqual(await told(t, { chapters: 12, volumes: 2 }), [
    { mediaId: 9, status: "COMPLETED", progress: 12, progressVolumes: 2 },
  ]);
});

test("a place this PC knows of old is not sent: they may have read on elsewhere", async (t) => {
  const stored = { status: "CURRENT", progress: 5, progressVolumes: 1, sync: "synced" };
  assert.deepEqual(await told(t, {}, stored), [{ mediaId: 9, status: "COMPLETED" }]);
});

/** AniList as an account that takes everything, or no connection. */
function account(t: test.TestContext) {
  const written: object[] = [];
  const now = { answers: true, written };
  const own = globalThis.fetch;
  t.after(() => void (globalThis.fetch = own));
  localStorage.clear();
  const expiresAt = Date.now() + 864e5;
  setSession({ accessToken: "made-up", createdAt: 1, expiresAt, userId: 7, userName: "Robin" });
  globalThis.fetch = (async (_: string, init: RequestInit = {}) => {
    if (!now.answers) throw new TypeError("Failed to fetch");
    const { variables } = JSON.parse(String(init.body));
    written.push(variables);
    return Response.json({ data: { SaveMediaListEntry: { id: 1, ...variables } } });
  }) as typeof fetch;
  return now;
}
const { flushPendingEBookTracking, saveEBookTracking } = await import("@/lib/ebook/tracking");
const book = { id: "anilist:9", anilistId: 9, title: "One" } as never;

test("what waited is sent later as it was said, all of it together", async (t) => {
  const anilist = account(t);
  const stored = { status: "CURRENT", progress: 5, progressVolumes: 1, sync: "synced" };
  localStorage.setItem(KEY, JSON.stringify({ "anilist:9": stored }));
  anilist.answers = false;
  await assert.rejects(saveEBookTracking(book, { status: "PLANNING", progress: 0 }));
  await assert.rejects(saveEBookTracking(book, { status: "COMPLETED" }));
  anilist.answers = true;
  await flushPendingEBookTracking();
  assert.deepEqual(anilist.written, [{ mediaId: 9, status: "COMPLETED", progress: 0 }]);
  await flushPendingEBookTracking();
  assert.equal(anilist.written.length, 1);
});

test("an entry that an older Harbor left waiting sends no 0 for a book that is read", async (t) => {
  const anilist = account(t);
  const left = { progress: 0, progressVolumes: 0, sync: "pending" };
  localStorage.setItem(
    KEY,
    JSON.stringify({
      "anilist:9": { ...left, status: "COMPLETED" },
      "anilist:10": { ...left, status: "PLANNING" },
    }),
  );
  await flushPendingEBookTracking();
  assert.deepEqual(anilist.written, [
    { mediaId: 9, status: "COMPLETED" },
    { mediaId: 10, status: "PLANNING", progress: 0, progressVolumes: 0 },
  ]);
});

test("what somebody else has left waiting is not told as one's own", async (t) => {
  const anilist = account(t);
  const waits = { status: "CURRENT", progress: 30, sync: "pending", said: { progress: 30 } };
  const save = () => saveEBookTracking(book, { status: "COMPLETED" });
  localStorage.setItem(KEY, JSON.stringify({ "anilist:9": { ...waits, account: 8 } }));
  await save();
  // Left by the same person before they signed in.
  localStorage.setItem(KEY, JSON.stringify({ "anilist:9": waits }));
  await save();
  assert.deepEqual(anilist.written, [
    { mediaId: 9, status: "COMPLETED" },
    { mediaId: 9, status: "COMPLETED", progress: 30 },
  ]);
});

test("a book that is marked while another one is sent keeps the newer mark", async (t) => {
  const anilist = account(t);
  const waits = { status: "CURRENT", sync: "pending" };
  localStorage.setItem(
    KEY,
    JSON.stringify({
      "anilist:8": { ...waits, said: { status: "CURRENT", progress: 2 } },
      "anilist:9": { ...waits, said: { status: "CURRENT", progress: 3 } },
    }),
  );
  const flushing = flushPendingEBookTracking();
  await saveEBookTracking(book, { status: "COMPLETED", progress: 12 });
  await flushing;
  const told = anilist.written.filter((one) => (one as { mediaId: number }).mediaId === 9);
  assert.deepEqual(told, [{ mediaId: 9, status: "COMPLETED", progress: 12 }]);
});
