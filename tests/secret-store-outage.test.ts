import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

const TRAKT = "harbor.trakt.session.v1";
const SIMKL = "harbor.simkl.session.v1";

const dom = new JSDOM("", { url: "http://localhost" });
Object.assign(globalThis, { window: dom.window, localStorage: dom.window.localStorage });

/** The file with the sign-ins on the disk. */
const disk = { content: "{}", readable: true, writes: 0 };
(dom.window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
  invoke: async (command: string, args: { content: string }) => {
    if (command === "secrets_read") {
      if (!disk.readable) throw new Error("used by another program");
      return disk.content;
    }
    if (command === "secrets_write") {
      disk.writes += 1;
      disk.content = args.content;
    }
    return null;
  },
};

let starts = 0;
async function harborStarts(readable = true) {
  disk.readable = readable;
  starts += 1;
  const store: typeof import("../src/lib/secret-store.ts") = await import(
    `../src/lib/secret-store.ts?start=${starts}`
  );
  await store.loadSecrets();
  return store;
}

test.beforeEach(() => {
  localStorage.clear();
  Object.assign(disk, { content: JSON.stringify({ [TRAKT]: "old", [SIMKL]: "kept" }), writes: 0 });
});

test("a sign-in renewed while the file could not be read is the one that counts", async () => {
  const during = await harborStarts(false);
  during.setSecret(TRAKT, "renewed");
  const after = await harborStarts();
  assert.deepEqual([after.getSecret(TRAKT), after.getSecret(SIMKL)], ["renewed", "kept"]);
  assert.deepEqual(JSON.parse(disk.content), { [TRAKT]: "renewed", [SIMKL]: "kept" });
  assert.equal(localStorage.getItem(TRAKT), null);
});
