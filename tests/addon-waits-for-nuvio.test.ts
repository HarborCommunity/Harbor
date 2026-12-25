import assert from "node:assert/strict";
import test from "node:test";
import { ACCOUNT, hiccups, inNuvio, settled, url, withNuvio } from "./helpers/addon-accounts";

const { installFromUrl, uninstallAddon, setAddonEnabled } =
  await import("../src/lib/addon-store.ts");
const { addAddonToNuvio, pullAddonsFromNuvio } = await import("../src/lib/nuvio/nuvio-sync.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");

const aWhile = async () => {
  for (let i = 0; i < 100; i++) await new Promise((next) => setImmediate(next));
};

/** `inNuvio`, and whose slot each change was sent to. It takes none while `takesChanges` is off. */
function nuvio(held: string[], known: string[]) {
  const account = inNuvio(held, known);
  const more = Object.assign(account, {
    sent: [] as string[],
    silent: () => (account.hiccup = hiccups["an answer 503"]),
    /** The next change arrives late. */
    late: false,
  });
  const answers = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (String(input).includes("/rpc/sync_push_addons")) {
      if (more.late) {
        more.late = false;
        await aWhile();
      }
      if (!account.takesChanges) return new Response("", { status: 503 });
      const { p_profile_id, p_addons } = JSON.parse(String(init?.body));
      const names = p_addons.map((a: { name: string }) => a.name).join(" ");
      const whose = loadNuvioState().session?.user.id === ACCOUNT ? "" : "other ";
      more.sent.push(`${whose}${p_profile_id}: ${names}`);
    }
    return answers(input, init);
  }) as typeof fetch;
  return more;
}
const shown = async (slot?: number) => (await pullAddonsFromNuvio(slot)).map((a) => a.name);
/** Another device puts its list there. */
const otherDevice = (...ids: string[]) =>
  fetch("https://made-up/rest/v1/rpc/sync_push_addons", {
    method: "POST",
    body: JSON.stringify({
      p_profile_id: 1,
      p_addons: ids.map((id) => ({ url: url(id), name: id, enabled: true })),
    }),
  });

for (const missing of ["list", "change"]) {
  test(`an add-on waits while Nuvio does not take the ${missing}, and is handed in once`, async () => {
    const account = nuvio(["a", "phone"], ["a"]);
    if (missing === "list") account.silent();
    else account.takesChanges = false;
    assert.equal((await installFromUrl(url("new"))).syncedToStremio, false);
    assert.ok(account.onThisPc().includes("new"), "it is there meanwhile");

    account.takesChanges = true;
    assert.deepEqual(await shown(), ["a", "phone", "new"]);
    await settled();
    assert.deepEqual(account.ids(), ["a", "phone", "new"]);

    await otherDevice("phone");
    assert.deepEqual(await shown(), ["phone"], "one that was handed in may be removed elsewhere");
    await settled();
    assert.deepEqual(account.ids(), ["phone"]);
  });
}

test("an add-on that is removed while it waits is not handed in", async () => {
  const account = nuvio(["a", "b"], ["a", "b"]);
  account.silent();
  await installFromUrl(url("new"));
  account.silent();
  await uninstallAddon("new", url("new"));
  assert.deepEqual(account.onThisPc(), ["a", "b"]);
  assert.deepEqual(await shown(), ["a", "b"]);

  account.silent();
  await installFromUrl(url("b"));
  account.silent();
  await assert.rejects(uninstallAddon("b", url("b")), "the account may still have this one");
  await settled();
  assert.deepEqual(account.sent, []);
});

test("an add-on that is removed while it is being handed in stays away", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  account.late = true;
  await shown();
  await uninstallAddon("new", url("new"));
  await aWhile();
  assert.deepEqual(account.sent, ["1: a new", "1: a"]);
  assert.deepEqual(account.ids(), ["a"]);
});

test("an add-on reaches the account when nothing can be stored here", async (t) => {
  const account = nuvio(["a"], ["a"]);
  const { setItem } = Object.getPrototypeOf(localStorage);
  t.mock.method(Object.getPrototypeOf(localStorage), "setItem", (key: string, value: string) => {
    if (key.includes("addons")) throw new DOMException("full", "QuotaExceededError");
    setItem.call(localStorage, key, value);
  });
  assert.equal(await addAddonToNuvio(1, { url: url("new"), name: "new" }), true);
  assert.deepEqual(account.ids(), ["a", "new"]);
});

test("what waits takes nothing away that is added at the same time", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("one"));
  await Promise.all([shown(), installFromUrl(url("two")), shown(), installFromUrl(url("three"))]);
  await settled();
  assert.deepEqual(account.ids(), ["a", "one", "two", "three"]);
});

test("an add-on that is switched off while it waits is handed in switched off", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  account.silent();
  setAddonEnabled(url("new"), false);
  await settled();
  assert.deepEqual(account.onThisPc(), ["a", "new off"]);
  await shown();
  await settled();
  assert.deepEqual(account.ids(), ["a", "new off"]);
});

test("an add-on waits for the slot and the account that it was added for", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  assert.deepEqual(await shown(2), ["a"]);
  const mine = loadNuvioState();
  const { session } = mine;
  assert.ok(session);
  const user = { ...session.user, id: "22222222-2222-4222-8222-222222222222" };
  saveNuvioState({ ...mine, session: { ...session, user } });
  assert.deepEqual(await shown(), ["a"]);
  await settled();
  assert.deepEqual(account.sent, []);

  withNuvio();
  await shown();
  await settled();
  assert.deepEqual(account.sent, ["1: a new"]);
});

test("nothing is handed in to an account that somebody signs in to meanwhile", async () => {
  const account = nuvio(["a"], ["a"]);
  account.silent();
  await installFromUrl(url("new"));
  const answers = globalThis.fetch;
  let lists = 0;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    // The first list is the one that the page asked for, the second belongs to the handing in.
    if (String(input).includes("/rest/v1/addons?") && ++lists === 2) {
      const mine = loadNuvioState();
      const { session } = mine;
      assert.ok(session);
      saveNuvioState({ ...mine, session: { ...session, user: { ...session.user, id: "other" } } });
    }
    return answers(input, init);
  }) as typeof fetch;
  await shown();
  await settled();
  assert.equal(lists, 2);
  assert.deepEqual(account.sent, []);
});
