import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { settled } from "./helpers/addon-accounts";
import { nuvioFamily } from "./helpers/nuvio-family.ts";

const { isNuvioSignedIn, nuvioFetch } = await import("../src/lib/nuvio/nuvio-client.ts");
const ask = () => nuvioFetch("/rest/v1/profiles");

/** More than that is no end, so the server falls silent. */
const MOST = 500;

/** Everybody who reads the account anew when it is another one: this is what 45 places do. */
function whoReadsItAnew(t: TestContext) {
  let heard = 0;
  const hear = () => {
    heard += 1;
    void ask().catch(() => {});
  };
  window.addEventListener("harbor:nuvio-state-changed", hear);
  t.after(() => window.removeEventListener("harbor:nuvio-state-changed", hear));
  return () => heard;
}

test("a sign-in that is renewed once an hour is nobody else's: nothing is read anew", async (t) => {
  const family = nuvioFamily();
  family.anHourLater();
  const heard = whoReadsItAnew(t);
  assert.equal((await ask()).status, 200);
  await settled();
  assert.ok(family.asked.includes("token"));
  assert.equal(heard(), 0);
});

test("many questions at once after an hour: one renewal does for all", async () => {
  const family = nuvioFamily();
  family.anHourLater();
  const all = await Promise.all(Array.from({ length: 5 }, ask));
  assert.deepEqual(
    all.map(({ status }) => status),
    [200, 200, 200, 200, 200],
  );
  assert.equal(family.asked.filter((command) => command === "token").length, 1);
  assert.equal(family.knowsThisPc(), true);
});

test("a server that refuses also what it has just renewed is asked with pauses, not without an end", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  nuvioFamily();
  whoReadsItAnew(t);
  const server = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    asked.push(String(input).includes("/token") ? "token" : "question");
    if (asked.length > MOST) return new Promise(() => {});
    return asked.at(-1) === "token" ? server(input, init) : new Response("", { status: 401 });
  }) as typeof fetch;
  const renewals = () => asked.filter((one) => one === "token").length;

  assert.equal((await ask()).status, 401);
  await settled();
  assert.equal(asked.length, 3, "asked, renewed, asked once more");
  for (let round = 0; round < 5; round += 1) assert.equal((await ask()).status, 401);
  assert.equal(renewals(), 1);
  assert.equal(isNuvioSignedIn(), true, "nobody is signed out by that");

  t.mock.timers.tick(61_000);
  await ask();
  assert.equal(renewals(), 2, "a minute later it is worth another try");

  // The clock of the PC is put back an hour.
  t.mock.timers.setTime(Date.now() - 3_600_000);
  await ask();
  assert.equal(renewals(), 3);
});

test("who hears late that the old key is refused takes the new one that is there", async () => {
  const family = nuvioFamily();
  const server = globalThis.fetch;
  let hearsLate = () => {};
  const isLate = new Promise<void>((done) => (hearsLate = done));
  let questions = 0;
  let renewals = 0;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (String(input).includes("/token")) {
      renewals += 1;
      return server(input, init);
    }
    questions += 1;
    // The first two went out with a key that was taken back before its hour was over.
    if (questions === 2) await isLate;
    if (questions <= 2 || new Headers(init?.headers).get("Authorization") === "Bearer made-up")
      return new Response("", { status: 401 });
    return Response.json([]);
  }) as typeof fetch;
  const [first, second] = [ask(), ask()];
  assert.equal((await first).status, 200);
  hearsLate();
  assert.equal((await second).status, 200);
  assert.equal(renewals, 1);
  assert.equal(family.knowsThisPc(), true);
});
