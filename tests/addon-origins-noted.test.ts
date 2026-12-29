import assert from "node:assert/strict";
import test from "node:test";
import { signedIn, signedOut, url } from "./helpers/addon-accounts.ts";

const { gatherCatalogAddons } = await import("../src/lib/addons.ts");
const { changeSession } = await import("../src/lib/auth.tsx");
const { recordStremioAddons, resolveAddonOrigin } =
  await import("../src/lib/nuvio/nuvio-addon-registry.ts");

const ben = { authKey: "bens", user: { _id: "ben", email: "" } } as never;

test("Home can tell an account's addons by their account as soon as it has read them", async () => {
  signedIn("films");
  recordStremioAddons([]);
  await gatherCatalogAddons("made-up");
  assert.equal(resolveAddonOrigin(url("films")), "stremio");
});

test("a list that arrives after its account was left is not noted", async () => {
  for (const leave of [signedOut, () => changeSession("one", ben)]) {
    signedIn("films");
    recordStremioAddons([]);
    const reading = gatherCatalogAddons("made-up");
    leave();
    await reading;
    assert.equal(resolveAddonOrigin(url("films")), "custom");
  }
});

test("an old sign-in that does not say whose it is takes its addresses along too", () => {
  const { list } = signedIn("films");
  const old = { authKey: "made-up", user: { email: "" } };
  localStorage.setItem("harbor.auth.one", JSON.stringify(old));
  recordStremioAddons(list);
  changeSession("one", null);
  assert.equal(resolveAddonOrigin(url("films")), "custom");
});

test("an account that does not answer keeps what was noted of it", async () => {
  const account = signedIn("films");
  await gatherCatalogAddons("made-up");
  signedIn("films").hiccup = () => new Response("", { status: 503 });
  recordStremioAddons(account.list);
  await gatherCatalogAddons("made-up");
  assert.equal(resolveAddonOrigin(url("films")), "stremio");
});
