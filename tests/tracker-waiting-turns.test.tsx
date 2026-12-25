import assert from "node:assert/strict";
import test from "node:test";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { act } from "./helpers/picker-dom.tsx";
import { later } from "./helpers/window-keys.tsx";

const trakt = await import("@/lib/trakt/pending-sync");
const simkl = await import("@/lib/simkl/pending-sync");
const traktSession = await import("@/lib/trakt/session");
const simklSession = await import("@/lib/simkl/session");

// The clock of the page only knows setTimeout, and what waits is sent every minute.
const repeats = new Map<number, ReturnType<typeof setTimeout>>();
let last = 0;
Object.assign(window, {
  setInterval: (run: () => void, ms: number) => {
    const id = ++last;
    const next = () =>
      repeats.set(
        id,
        setTimeout(() => (next(), run()), ms),
      );
    next();
    return id;
  },
  clearInterval: (id: number) => {
    clearTimeout(repeats.get(id));
    repeats.delete(id);
  },
});

const film = (at: number) => `tt${1000 + at}`;
const films = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => film(from + i));

type Reply = () => Response | Promise<Response>;
const noConnection: Reply = () => Promise.reject(new TypeError("Failed to fetch"));
const refuses: Reply = () => Response.json({}, { status: 404 });

const services = {
  Trakt: {
    signIn: () =>
      traktSession.setSession({
        accessToken: "made-up",
        refreshToken: "made-up",
        createdAt: Math.floor(Date.now() / 1000),
        expiresIn: 90 * 24 * 3600,
        username: "somebody",
      }),
    signOut: () => traktSession.setSession(null),
    wait: (id: string) => void trakt.recordPendingStop(id, undefined, 100),
    waiting: () => trakt.listPendingStops().map((p) => p.metaId),
    takes: () => Response.json({ action: "scrobble", added: { movies: 1 } }),
    slower: () => new Response("", { status: 429, headers: { "Retry-After": "240" } }),
  },
  Simkl: {
    signIn: () => simklSession.setSession({ accessToken: "made-up", username: "somebody" }),
    signOut: () => simklSession.setSession(null),
    wait: (id: string) => simkl.recordPendingWatch(id, undefined, id),
    waiting: () => simkl.listPendingWatches().map((p) => p.metaId),
    takes: () => Response.json({ added: { movies: 1 } }),
    slower: () =>
      Response.json(
        { error: "user_limit_exceeded" },
        { status: 429, headers: { "Retry-After": "240" } },
      ),
  },
};

for (const [name, service] of Object.entries(services)) {
  /** Somebody is signed in, with `ids` waiting; a title gets what `reply` says. `asked` are the titles sent. */
  const withWaiting = async (
    ids: string[],
    reply: (id: string) => Reply,
    run: (asked: string[]) => Promise<void>,
  ) => {
    const asked: string[] = [];
    const before = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const id = /"(tt\d+)"/.exec(String(init?.body ?? ""))?.[1];
      if (!id) return Response.json([]);
      if (asked.at(-1) !== id) asked.push(id);
      return reply(id)();
    }) as typeof fetch;
    const { unmount } = await openHarbor(null, () => {});
    try {
      await act(() => {
        service.signIn();
        // What came last stands first.
        for (const id of [...ids].reverse()) service.wait(id);
      });
      await run(asked);
    } finally {
      await unmount();
      service.signOut();
      globalThis.fetch = before;
    }
  };

  test(`${name}: a service that is down gets three titles a minute, and all of them in the end`, async () => {
    let up = false;
    const reply = () => (up ? service.takes : noConnection);
    await withWaiting(films(1, 10), reply, async (asked) => {
      await later(30);
      asked.length = 0;
      await later(60);
      assert.equal(asked.length, 3);
      await later(120);
      assert.equal(new Set(asked).size, 9, "another three each time");
      assert.equal(service.waiting().length, 10);
      up = true;
      await later(120);
      assert.deepEqual(service.waiting(), []);
    });
  });

  test(`${name}: titles that it never takes do not hold up the others`, async () => {
    const never = films(1, 4);
    const reply = (id: string) => (never.includes(id) ? refuses : service.takes);
    await withWaiting(films(1, 12), reply, async () => {
      await later(150);
      assert.deepEqual(service.waiting().sort(), never);
    });
  });

  test(`${name}: titles that it does not take among others do not end a pass`, async () => {
    const never = films(21, 28).filter((_, i) => i % 2 === 0);
    const reply = (id: string) => (never.includes(id) ? refuses : service.takes);
    await withWaiting(films(21, 28), reply, async () => {
      await later(19);
      assert.deepEqual(service.waiting().sort(), never, "the next pass is after 20 seconds");
    });
  });

  test(`${name}: "slower" ends it at once, until the time that it says`, async () => {
    let slow = true;
    const reply = () => (slow ? service.slower : service.takes);
    await withWaiting(films(1, 10), reply, async (asked) => {
      await later(200);
      assert.equal(asked.length, 1);
      slow = false;
      await later(240);
      assert.deepEqual(service.waiting(), []);
    });
  });
}
