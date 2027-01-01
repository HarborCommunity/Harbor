import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "./helpers/picker-dom.tsx";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { settle } from "./helpers/window-keys.tsx";
import { wholePage } from "./helpers/whole-page.tsx";

// Another device puts a title into the queue of Harbor on this PC.
mockIPC(() => null, { shouldMockEvents: true });
mockWindows("main");
const { emit } = await import("@tauri-apps/api/event");
const { PlayOnReceiver } = await import("@/components/play-on-receiver");
const { queueClear, queueIndexOf } = await import("@/lib/queue");

const FILMS: Record<string, string[]> = {
  tt0000071: ["Family"],
  tt0000072: ["Horror"],
};

async function sends(metaId: string) {
  const command = { action: "queueMeta", metaId, metaType: "movie", name: metaId };
  const raw = JSON.stringify({ t: "cmd", command });
  await act(() => emit("remote://cmd", { clientId: 1, raw, authed: true }));
}
const isQueuedAt = (id: string) => queueIndexOf({ id, type: "movie", name: id });

async function queued(t: TestContext, isChild: boolean) {
  const view = await openHarbor(wholePage(<PlayOnReceiver />), () => {
    localStorage.clear();
    const kid = { age: 7, curfewMinutes: null, parentPinHash: null };
    const profiles = [
      { id: "parent", name: "Parent", isPrimary: true },
      { id: "child", name: "Child", isPrimary: false, kid },
    ];
    const activeId = isChild ? "child" : "parent";
    localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId, profiles }));
    globalThis.fetch = (async (input: string) => {
      const id = /tt\d+/.exec(String(input))?.[0] ?? "";
      const meta = { id, type: "movie", name: id, genres: FILMS[id] };
      return Response.json(FILMS[id] ? { meta } : {});
    }) as typeof fetch;
  });
  t.after(view.unmount);
  queueClear();
  await settle(100);
  for (const metaId of Object.keys(FILMS)) await sends(metaId);
  await settle(300);
  return Object.keys(FILMS).filter((id) => isQueuedAt(id) >= 0);
}

test("the queue of a child takes only what is for children", async (t) => {
  assert.deepEqual(await queued(t, true), ["tt0000071"]);
});

test("the queue of a grown-up takes everything", async (t) => {
  assert.deepEqual(await queued(t, false), ["tt0000071", "tt0000072"]);
});

test("the queue of a child keeps the order in which the titles were sent", async (t) => {
  await queued(t, true);
  queueClear();
  let go = () => {};
  const slow = new Promise<void>((done) => (go = done));
  globalThis.fetch = (async (input: string) => {
    const id = /tt\d+/.exec(String(input))![0];
    if (id === "tt0000073") await slow;
    return Response.json({ meta: { id, type: "movie", name: id, genres: ["Family"] } });
  }) as typeof fetch;
  await sends("tt0000073");
  await sends("tt0000074");
  await settle(100);
  await act(async () => go());
  await settle(300);
  assert.deepEqual([isQueuedAt("tt0000073"), isQueuedAt("tt0000074")], [0, 1]);
});
