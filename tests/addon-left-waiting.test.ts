import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";

const WAITS = "harbor.nuvio.addons.waiting.v1.an-account.slot.1";
const LIBRARY = "harbor.nuvio.library.pending_v1.an-account";

/** Harbor starts with what an older version left on this PC. */
async function startsWith(state: object, name: string) {
  localStorage.clear();
  localStorage.setItem("harbor.nuvio.state.v1", JSON.stringify(state));
  localStorage.setItem(WAITS, '[{"url":"https://new.example/let-me-in/manifest.json"}]');
  localStorage.setItem(LIBRARY, "[1]");
  await import(`../src/lib/nuvio/nuvio-auth.ts?${name}`);
  return [WAITS, LIBRARY].map((key) => localStorage.getItem(key) !== null);
}

test("an add-on that an older version left waiting at a sign-out goes at the next start", async () => {
  const left = { accountId: "an-account", profiles: [] };
  assert.deepEqual(await startsWith({ session: null, left }, "left"), [false, true]);
});

test("it stays while somebody is signed in or the sign-in ran out by itself", async () => {
  const session = { access_token: "made-up", user: { id: "an-account" } };
  assert.deepEqual(await startsWith({ session }, "here"), [true, true]);
  const ranOut = { session: null, accountId: "an-account" };
  assert.deepEqual(await startsWith(ranOut, "ran-out"), [true, true]);
});
