import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import * as jsx from "react/jsx-runtime";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import { loadSource } from "./helpers/load-source.ts";

function panel(t: TestContext, reply?: () => Promise<unknown>) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const doc = Object.assign(new EventTarget(), { hidden: false, body: {} });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  const window = new EventTarget();
  let author: string | null = "anna";
  let changed!: () => void;
  const requests: string[] = [];
  let away = false;
  const visibility = loadSource("src/lib/visibility.ts", {
    react: {},
    "./window-away": {
      isWindowAway: () => away,
      onWindowAwayChange(listener: () => void) {
        window.addEventListener("away", listener);
        return () => window.removeEventListener("away", listener);
      },
    },
  });
  const store = loadSource("src/lib/social/party-invite-store.ts", {
    "@/lib/visibility": visibility,
    react: { useSyncExternalStore: (_: unknown, snapshot: () => unknown) => snapshot() },
    "@/lib/theme-auth": {
      currentAuthor: () => author && { id: author },
      subscribeAuthor: (fn: () => void) => (changed = fn),
    },
    "@/lib/together/invite": {},
    "./party-invites": {
      listPartyInvites: async () => {
        assert.ok(author);
        requests.push(author);
        if (reply) return reply();
        return { pending: [], recent: [], pendingCount: 0 };
      },
    },
  }) as typeof import("@/lib/social/party-invite-store");
  const center = hookHarness(
    "src/components/party-invite-center.tsx",
    "PartyInviteCenter",
    {
      "react/jsx-runtime": jsx,
      "react-dom": { createPortal: (node: unknown) => node },
      "lucide-react": {},
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/lib/social/party-invite-store": store,
    },
    { window },
  );
  center.render();
  t.after(() => {
    center.unmount();
    Reflect.deleteProperty(globalThis, "document");
  });
  return {
    requests,
    state: store.getPartyInviteState,
    open() {
      store.openPartyInvites();
      center.render();
    },
    close() {
      window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
      center.render();
    },
    hidden(value: boolean) {
      doc.hidden = value;
      doc.dispatchEvent(new Event("visibilitychange"));
    },
    away(value: boolean) {
      away = value;
      window.dispatchEvent(new Event("away"));
    },
    login(id: string | null) {
      author = id;
      changed();
    },
    unmount: center.unmount,
    async hour() {
      await flushPromises();
      for (let i = 0; i < 120; i++) {
        t.mock.timers.tick(30_000);
        await flushPromises();
      }
      return requests.length;
    },
  };
}

test("only a visible, open invitation panel polls every 30 seconds", async (t) => {
  const p = panel(t);
  const closed = await p.hour();
  p.open();
  const opened = p.requests.length;
  const visible = await p.hour();
  p.hidden(true);
  const hidden = await p.hour();
  p.hidden(false);
  const resumed = p.requests.length;
  p.close();
  const closedAgain = await p.hour();
  assert.deepEqual(
    [
      closed,
      opened - closed,
      visible - opened,
      hidden - visible,
      resumed - hidden,
      closedAgain - resumed,
    ],
    [0, 1, 120, 0, 1, 0],
  );
});

test("minimizing with a visible WebView pauses polling until restore", async (t) => {
  const p = panel(t);
  p.open();
  await flushPromises();
  p.away(true);
  p.login("ben");
  assert.equal(await p.hour(), 1);
  p.away(false);
  p.hidden(false);
  assert.deepEqual(p.requests, ["anna", "ben"]);
  p.close();
  p.away(true);
  p.away(false);
  assert.equal(await p.hour(), 2);
});

test("returning starts a fresh request even if the previous one is still pending", async (t) => {
  const old = Promise.withResolvers<unknown>();
  const p = panel(t, async () =>
    p.requests.length === 1 ? old.promise : { pending: [{ id: "new" }] },
  );
  p.open();
  p.hidden(true);
  p.hidden(false);
  await flushPromises();
  old.resolve({ pending: [{ id: "old" }] });
  await flushPromises();
  assert.deepEqual(p.state().pending, [{ id: "new" }]);
});

test("opening from a notification while hidden waits for visibility and cleans up on unmount", async (t) => {
  const p = panel(t);
  p.hidden(true);
  p.open();
  await flushPromises();
  assert.equal(p.requests.length, 0);
  p.hidden(false);
  p.open();
  await flushPromises();
  assert.equal(p.requests.length, 1);
  p.unmount();
  p.hidden(true);
  p.hidden(false);
  assert.equal(await p.hour(), 1);
});

test("account changes refresh an active panel and signed-out ticks send nothing", async (t) => {
  const p = panel(t);
  p.login("ben");
  p.open();
  await flushPromises();
  p.login(null);
  await p.hour();
  p.login("anna");
  assert.deepEqual(p.requests, ["ben", "anna"]);
});

test("reopening keeps valid invitations through a failed refresh and clears them on account change", async (t) => {
  const invite = (id: string, ms: number) => ({
    id,
    expiresAt: new Date(Date.now() + ms).toISOString(),
  });
  const valid = invite("valid", 90_000);
  const retry = Promise.withResolvers<unknown>();
  const p = panel(t, async () =>
    p.requests.length === 1
      ? {
          pending: [valid, invite("closed", 1000), invite("loading", 3000)],
          recent: [{ id: "past" }],
        }
      : retry.promise,
  );
  p.open();
  await flushPromises();
  p.close();
  t.mock.timers.tick(2000);
  p.open();
  assert.equal(p.state().loading, true);
  assert.deepEqual(
    p.state().pending.map((i) => i.id),
    ["valid", "loading"],
  );
  t.mock.timers.tick(2000);
  retry.reject(new Error("offline"));
  await flushPromises();
  assert.equal(p.state().error, "offline");
  assert.deepEqual(p.state().pending, [valid]);
  p.away(true);
  assert.deepEqual(p.state().pending, [valid]);
  assert.deepEqual(p.state().recent, [{ id: "past" }]);
  p.login("ben");
  assert.deepEqual(p.state().pending, []);
  assert.deepEqual(p.state().recent, []);
});
