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

/** A second person here, with a Stremio account of their own unless `user` says another. */
function withTwo(activeId: string, user = "two") {
  signedIn("films");
  recordStremioAddons([]);
  const profiles = ["one", "two"].map((id) => ({ id, name: id, isPrimary: id === "one" }));
  const opens = (id: string) =>
    localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: id, profiles }));
  opens(activeId);
  const session = { authKey: "of-two", user: { _id: user, email: "" } };
  localStorage.setItem("harbor.auth.two", JSON.stringify(session));
  return { opens };
}
const origin = () => resolveAddonOrigin(url("films"));

test("signing somebody else out keeps what is noted of who is here", async () => {
  withTwo("one");
  await gatherCatalogAddons("made-up");
  changeSession("two", null);
  assert.equal(origin(), "stremio");
  changeSession("one", null);
  assert.equal(origin(), "custom");
});

test("an account that two people use stays noted while one of them is signed in", async () => {
  withTwo("one", "u");
  await gatherCatalogAddons("made-up");
  changeSession("two", null);
  assert.equal(origin(), "stremio");
});

test("nor does it go when the one who is here takes another account", async () => {
  withTwo("one", "u");
  await gatherCatalogAddons("made-up");
  changeSession("one", ben);
  assert.equal(origin(), "stremio");
  changeSession("two", null);
  assert.equal(origin(), "custom");
});

test("what is noted of somebody goes with their account, also when another person is here", async () => {
  const people = withTwo("two");
  await gatherCatalogAddons("of-two");
  assert.equal(
    origin(),
    "stremio",
    "the second person's account counts as much as the first one's",
  );
  people.opens("one");
  changeSession("two", null);
  assert.equal(origin(), "custom");
});

test("a list of the second person that arrives after they signed out is not noted", async () => {
  withTwo("two");
  const reading = gatherCatalogAddons("of-two");
  changeSession("two", null);
  await reading;
  assert.equal(origin(), "custom");
});

test("an account that does not answer keeps what was noted of it", async () => {
  const account = signedIn("films");
  await gatherCatalogAddons("made-up");
  signedIn("films").hiccup = () => new Response("", { status: 503 });
  recordStremioAddons(account.list);
  await gatherCatalogAddons("made-up");
  assert.equal(resolveAddonOrigin(url("films")), "stremio");
});
