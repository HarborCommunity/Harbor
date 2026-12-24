import assert from "node:assert/strict";
import test from "node:test";
import { hiccups, inNuvio, settled, signedIn, signedOut, url } from "./helpers/addon-accounts";

const { installFromUrl, uninstallAddon, loadInstalled, setAddonEnabled } =
  await import("../src/lib/addon-store.ts");
const { pullAddonsFromNuvio } = await import("../src/lib/nuvio/nuvio-sync.ts");

test("a new add-on joins the account's list", async () => {
  const account = signedIn("a", "b");
  assert.equal((await installFromUrl(url("new"))).syncedToStremio, true);
  assert.deepEqual(account.ids(), ["a", "b", "new"]);
});

for (const [name, hiccup] of Object.entries(hiccups)) {
  test(`the account keeps its add-ons when one is added during ${name}`, async () => {
    const account = signedIn("a", "b");
    account.hiccup = hiccup;
    const { syncedToStremio } = await installFromUrl(url("new"));
    assert.deepEqual(account.ids(), ["a", "b"]);
    assert.equal(syncedToStremio, false, "and nobody is told that it is in the account");
    assert.equal(loadInstalled().length, 1, "it is on this PC");
  });
}

test("an account without add-ons gets its first one", async () => {
  const account = signedIn();
  assert.equal((await installFromUrl(url("new"))).syncedToStremio, true);
  assert.deepEqual(account.ids(), ["new"]);
});

test("an add-on is not called removed while the account still has it", async () => {
  const account = signedIn("a", "b");
  account.hiccup = hiccups["an answer 503"];
  await assert.rejects(uninstallAddon("a", url("a")));
  assert.deepEqual(account.ids(), ["a", "b"]);
  account.takesChanges = false;
  await assert.rejects(uninstallAddon("a", url("a")));
  account.takesChanges = true;
  await uninstallAddon("a", url("a"));
  assert.deepEqual(account.ids(), ["b"]);
});

test("two add-ons that are added at the same time both reach the account", async () => {
  const account = signedIn("a");
  await Promise.all([installFromUrl(url("one")), installFromUrl(url("two"))]);
  assert.deepEqual(account.ids().sort(), ["a", "one", "two"]);
});

test("Nuvio keeps what another device added, although this PC does not know it yet", async () => {
  const account = inNuvio(["a", "phone"], ["a"]);
  assert.equal((await installFromUrl(url("new"))).syncedToStremio, true);
  assert.deepEqual(account.ids(), ["a", "phone", "new"]);
  await uninstallAddon("a", url("a"));
  assert.deepEqual(account.ids(), ["phone", "new"]);
  assert.deepEqual(account.onThisPc(), ["phone", "new"]);
});

test("Nuvio's add-ons are still there without a connection", async () => {
  const account = inNuvio(["a", "phone"], []);
  assert.equal((await pullAddonsFromNuvio()).length, 2);
  account.hiccup = hiccups["no connection"];
  assert.deepEqual(
    (await pullAddonsFromNuvio()).map((a) => a.name),
    ["a", "phone"],
  );
});

for (const [name, hiccup] of Object.entries(hiccups)) {
  test(`Nuvio keeps its add-ons when one is added during ${name}`, async () => {
    const account = inNuvio(["a", "b"], []);
    account.hiccup = hiccup;
    assert.equal((await installFromUrl(url("new"))).syncedToStremio, false);
    assert.deepEqual(account.ids(), ["a", "b"]);
    assert.deepEqual(account.onThisPc(), ["new"], "it is on this PC");
  });
}

test("Nuvio is not said to have lost an add-on that it still has", async () => {
  const account = inNuvio(["a", "b"], ["a", "b"]);
  account.hiccup = hiccups["an answer 503"];
  await assert.rejects(uninstallAddon("a", url("a")));
  assert.deepEqual(account.ids(), ["a", "b"]);
});

test("without an account an add-on simply goes", async () => {
  for (const provider of ["stremio", "nuvio"]) {
    signedOut();
    localStorage.setItem("harbor.account-provider", provider);
    await installFromUrl(url("a"));
    assert.equal(loadInstalled().length, 1, provider);
    await uninstallAddon("a", url("a"));
    assert.equal(loadInstalled().length, 0, provider);
  }
});

test("an add-on that is switched off takes no other one from Nuvio", async () => {
  const account = inNuvio(["a", "phone"], ["a"]);
  const heard: string[][] = [];
  window.addEventListener("harbor:nuvio-addons-changed", () => heard.push(account.ids()));
  setAddonEnabled(url("a"), false);
  setAddonEnabled(url("phone"), false);
  setAddonEnabled(url("phone"), true);
  await settled();
  assert.deepEqual(account.ids(), ["a off", "phone"]);
  assert.deepEqual(heard.at(-1), ["a off", "phone"], "the pages hear of it once it is there");
  account.hiccup = hiccups["an answer 503"];
  setAddonEnabled(url("phone"), false);
  await settled();
  assert.deepEqual(account.ids(), ["a off", "phone"]);
  setAddonEnabled(url("of Stremio"), false);
  await settled();
  assert.deepEqual(account.ids(), ["a off", "phone"]);
});
