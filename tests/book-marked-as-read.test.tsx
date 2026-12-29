import assert from "node:assert/strict";
import test from "node:test";
import { settle } from "./helpers/window-keys.tsx";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { wholePage } from "./helpers/whole-page.tsx";

// "Mark as Read" is there before AniList has said where one is. A chapter 0 that nobody has said would then
// go over the real place in the account.
const { EBookWheelMenu } = await import("@/views/ebook/ebook-wheel-menu");
const { setSession } = await import("@/lib/anilist/session");

/** What AniList is told when somebody marks this book as read. */
async function told(t: test.TestContext, counts: { chapters?: number; volumes?: number }) {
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
