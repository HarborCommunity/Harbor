import assert from "node:assert/strict";
import test from "node:test";
import { click } from "./helpers/window-keys.tsx";
import { openHarbor, typeInto } from "./helpers/harbor-page.tsx";

const { LetterboxdPanel } = await import("@/views/settings/letterboxd-panel");
const { getLetterboxdSession, setLetterboxdSession } = await import("@/lib/stremboxd/session");

const user = { id: "0123456789abcdef0123456789abcdef", username: "one", displayName: "One" };

/**
 * The Letterboxd page of the settings, for somebody with an account at Stremboxd. Whatever is saved
 * there replaces everything that the person set up on stremboxd.com, also for Stremio.
 */
async function letterboxd({ signedIn }: { signedIn: boolean }) {
  const saved: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const address = String(input instanceof Request ? input.url : input);
    if (!address.includes("stremboxd.com")) return new Response(null, { status: 404 });
    if (address.endsWith("/auth/login"))
      return Response.json({ userToken: "made-up", manifestUrl: "", user, lists: [] });
    if (init?.method === "POST") saved.push(address);
    return Response.json({ success: true, catalogs: [], metas: [] });
  }) as typeof fetch;
  const view = await openHarbor(<LetterboxdPanel />, () => {
    const letterboxd = { enabled: true, mode: "full", username: signedIn ? "one" : "" };
    localStorage.setItem("harbor.settings.shared", JSON.stringify({ letterboxd }));
    setLetterboxdSession(
      signedIn
        ? { userToken: "made-up", userId: user.id, username: "one", displayName: "One", loginAt: 1 }
        : null,
    );
  });
  return { ...view, saved };
}

test("what somebody set up on stremboxd.com stays when Harbor starts", async () => {
  const { saved, restart, unmount } = await letterboxd({ signedIn: true });
  try {
    await restart();
    assert.deepEqual(saved, []);
  } finally {
    await unmount();
  }
});

test("it stays when another catalog is chosen for Harbor", async () => {
  const { saved, unmount } = await letterboxd({ signedIn: true });
  try {
    await click(/^Popular this week/i);
    assert.deepEqual(saved, []);
  } finally {
    await unmount();
  }
});

test("it stays when somebody signs in", async () => {
  const { saved, unmount } = await letterboxd({ signedIn: false });
  try {
    const field = (type: string) =>
      document.querySelector<HTMLInputElement>(`input[type="${type}"]`)!;
    await typeInto(field("text"), "one");
    await typeInto(field("password"), "made-up");
    await click("Connect");
    assert.equal(getLetterboxdSession()?.username, "one");
    assert.deepEqual(saved, []);
  } finally {
    await unmount();
  }
});
