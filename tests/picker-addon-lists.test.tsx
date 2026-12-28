import { act, draw } from "./helpers/picker-dom.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { useState } from "react";
import {
  ACCOUNT,
  addon,
  hiccups,
  inNuvio,
  settled,
  signedIn,
  signedOut,
  url,
} from "./helpers/addon-accounts.ts";

const { setAddonEnabled } = await import("@/lib/addon-store");
const { DEFAULT } = await import("@/lib/settings/defaults");
const { stremioSessionKey } = await import("@/lib/stremio-session");
const { whoIsThere } = await import("@/lib/active-profile-id");
const { answeredNuvioAddons, clearCachedNuvioAddons, fetchNuvioAddons } =
  await import("@/lib/nuvio/nuvio-sync");
const { changeOfNuvioSlots, clearNuvioSlot } = await import("@/lib/nuvio/nuvio-slot");
const { useAddons } = await import("@/views/play-picker/use-addons");

type Found = ReturnType<typeof useAddons>;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
const settings = { ...DEFAULT, pluginsEnabled: false };
const MISSING = { none: true, unread: false };
const THERE = { none: false, unread: false };
const UNREAD = { none: false, unread: true };

const details = (id: string) => {
  const made = addon(id);
  return { ...made, manifest: { ...made.manifest, resources: ["catalog"] } };
};
const storeHere = (owner: string, ...list: object[]) =>
  localStorage.setItem(
    `harbor.installed-addons.${owner}`,
    JSON.stringify(list.map((a, i) => ({ id: `stored-${i}`, installedAt: 1, ...a }))),
  );
const answersWith = (own: (address: string, others: () => Promise<Response>) => unknown) => {
  const others = globalThis.fetch as unknown as Fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    own(String(input), () => others(input, init))) as typeof fetch;
};

/** In Nuvio with these add-ons, of which `details` brings no streams. */
function nuvio(held: string[], known: string[] = []) {
  const account = inNuvio(held, known);
  answersWith((address, others) =>
    address === url("details") ? Response.json(details("details").manifest) : others(),
  );
  return account;
}
const nuvioIsDown = () =>
  answersWith((address, others) =>
    address.includes("/rest/v1/addons?") ? hiccups["an answer 503"]() : others(),
  );

const until = async (done: () => boolean, what: string) => {
  for (let i = 0; i < 600 && !done(); i++)
    await act(() => new Promise((next) => setTimeout(next, 5)));
  assert.ok(done(), what);
};

/** Opens the picker and gives what it knows of the add-ons, now and later. */
async function opens(t: TestContext, authKey: string | null = "made-up") {
  let found: Found = null!;
  let signsIn: (who: string) => void = () => {};
  const drawn: string[] = [];
  const Picker = () => {
    const [who, setWho] = useState(authKey);
    signsIn = setWho;
    found = useAddons(who, settings);
    drawn.push(`${whoIsThere()}: ${names() ?? "not read yet"}`);
    return null;
  };
  const names = () => found.addons?.map((a) => a.manifest.id).join(" ");
  const page = await draw(<Picker />);
  t.after(page.unmount);
  await until(() => found.addons !== null, "the lists are read");
  return {
    names,
    /** Whose picker showed which add-ons, each time it was drawn. */
    drawn,
    knows: () => ({ none: found.noStreamAddon, unread: found.unreadAddons }),
    signsIn: (who: string) => act(() => signsIn(who)),
    has: (list: string) => until(() => names() === list, `${names()} instead of ${list}`),
  };
}

test("Nuvio's list says whether a stream addon is there, also when it is empty", async (t) => {
  nuvio([]);
  assert.deepEqual((await opens(t)).knows(), MISSING);
  nuvio(["details"]);
  assert.deepEqual((await opens(t)).knows(), MISSING);
  nuvio(["details", "streams"]);
  assert.deepEqual((await opens(t)).knows(), THERE);
});

test("a stream addon that is switched off in Nuvio is installed all the same", async (t) => {
  const account = nuvio(["details", "streams"]);
  setAddonEnabled(url("streams"), false);
  await until(() => account.ids().includes("streams off"), "Nuvio knows that it is off");
  // Another PC only knows it from the account.
  localStorage.removeItem("harbor.addons.disabled.nuvio-1");
  const picker = await opens(t);
  assert.equal(picker.names(), "details");
  assert.deepEqual(picker.knows(), THERE);
});

test("add-ons left on this device say nothing while Nuvio has a list of its own", async (t) => {
  nuvio(["details"]);
  storeHere("nuvio-1", details("one"), details("two"));
  assert.deepEqual((await opens(t)).knows(), MISSING);
});

test("a Nuvio account that does not answer is not one without a stream addon", async (t) => {
  nuvio(["streams"]);
  nuvioIsDown();
  assert.deepEqual((await opens(t)).knows(), UNREAD);
  nuvio(["details", "streams"], ["details"]);
  nuvioIsDown();
  const known = await opens(t);
  assert.equal(known.names(), "details");
  assert.deepEqual(known.knows(), UNREAD, "its list may have grown since");
  nuvio(["streams"], ["streams"]);
  nuvioIsDown();
  const older = await opens(t);
  assert.equal(older.names(), "streams");
  assert.deepEqual(older.knows(), THERE, "the stream addon known so far was asked");
});

test("a Nuvio account that was signed out of has not answered yet when it is back", async (t) => {
  nuvio(["streams"]);
  await opens(t);
  assert.equal(answeredNuvioAddons()?.length, 1);
  clearCachedNuvioAddons();
  assert.equal(answeredNuvioAddons(), null);
});

test("signing out of Nuvio also forgets when its add-ons were last looked at", async () => {
  nuvio(["streams"]);
  let looks = 0;
  answersWith((address, others) => {
    if (address === url("streams")) looks++;
    return others();
  });
  const read = async () => {
    assert.equal((await fetchNuvioAddons()).length, 1);
    await settled();
    return looks;
  };
  assert.equal(await read(), 1);
  assert.equal(await read(), 1, "looked at a moment ago");
  clearCachedNuvioAddons();
  assert.equal(await read(), 2);
});

test("a Nuvio profile whose place was emptied or changed has not answered yet", async (t) => {
  const changes = { emptied: () => clearNuvioSlot(1), changed: changeOfNuvioSlots(1, 2).move };
  for (const [what, change] of Object.entries(changes)) {
    nuvio(["streams"]);
    await opens(t);
    assert.equal(answeredNuvioAddons()?.length, 1);
    change();
    assert.equal(answeredNuvioAddons(), null, what);
  }
});

test("a broken entry in Nuvio's list does not keep the picker waiting", async (t) => {
  nuvio([]);
  const entries = [null, "text", { name: "no address" }, { url: url("streams"), name: "streams" }];
  answersWith((address, others) =>
    address.includes("/rest/v1/addons?") ? Response.json(entries) : others(),
  );
  const picker = await opens(t);
  assert.equal(picker.names(), "streams");
  assert.deepEqual(picker.knows(), THERE);
});

test("nor does a broken entry in the copy on this PC", async (t) => {
  nuvio([]);
  nuvioIsDown();
  const kept = [null, { url: url("streams"), name: "streams", enabled: true, sort_order: 0 }];
  localStorage.setItem(`harbor.nuvio.addons.v1.${ACCOUNT}.slot.1`, JSON.stringify(kept));
  const picker = await opens(t);
  assert.equal(picker.names(), "streams");
  assert.deepEqual(picker.knows(), THERE);
});

test("a Stremio account that does not answer is not one without a stream addon", async (t) => {
  signedIn("streams").hiccup = hiccups["an answer 503"];
  assert.deepEqual((await opens(t)).knows(), UNREAD);
});

test("an add-on here that cannot be read may be a stream addon", async (t) => {
  signedOut();
  storeHere("one", { transportUrl: url("gone") });
  answersWith((address, others) =>
    address === url("gone") ? new Response("", { status: 503 }) : others(),
  );
  assert.deepEqual((await opens(t, null)).knows(), UNREAD);
});

test("an add-on of the account that cannot be read may be a stream addon", async (t) => {
  const account = signedIn();
  const made = addon("away");
  account.list = [details("details"), { ...made, manifest: { ...made.manifest, resources: [] } }];
  answersWith((address, others) =>
    address === url("away") ? new Response("", { status: 503 }) : others(),
  );
  assert.deepEqual((await opens(t)).knows(), UNREAD);
});

test("a status card that cannot be read hides no stream addon", async (t) => {
  const account = signedIn();
  const made = addon("aiostatus");
  account.list = [details("details"), { ...made, manifest: { ...made.manifest, resources: [] } }];
  answersWith((address, others) =>
    address === url("aiostatus") ? new Response("", { status: 503 }) : others(),
  );
  assert.deepEqual((await opens(t)).knows(), MISSING);
});

test("an add-on that was read and offers nothing is not an unread one", async (t) => {
  const account = signedIn();
  const made = addon("bare");
  const bare = { ...made, manifest: { ...made.manifest, resources: [] } };
  account.list = [bare];
  answersWith((address, others) =>
    address === url("bare") ? Response.json(bare.manifest) : others(),
  );
  assert.deepEqual((await opens(t)).knows(), MISSING);
});

test("an older copy without streams does not hide a stream addon that is switched off", async (t) => {
  signedIn("streams");
  storeHere("one", details("streams"));
  setAddonEnabled(url("streams"), false);
  assert.deepEqual((await opens(t)).knows(), THERE);
});

test("what is known of one account is not said of the next", async (t) => {
  const account = signedIn();
  account.list = [details("details")];
  const picker = await opens(t);
  assert.deepEqual(picker.knows(), MISSING);

  let tell: () => void = () => {};
  const late = new Promise<void>((done) => (tell = done));
  answersWith((_, others) => late.then(others));
  account.list = [addon("streams")];
  const session = { authKey: "another", user: { _id: "v", email: "" } };
  localStorage.setItem(stremioSessionKey("one"), JSON.stringify(session));
  await picker.signsIn("another");
  assert.equal(picker.knows().none, false);
  assert.equal(picker.names(), undefined, "nor is it searched with their add-ons");
  tell();
  await picker.has("streams");
  assert.deepEqual(picker.knows(), THERE);
});

test("another person's add-ons are read as soon as they are there", async (t) => {
  signedOut();
  storeHere("one", details("details"));
  storeHere("two", addon("streams"));
  const picker = await opens(t, null);
  assert.deepEqual(picker.knows(), MISSING);
  const profiles = ["one", "two"].map((id) => ({ id, name: id, isPrimary: id === "one" }));
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: "two", profiles }));
  await act(() => window.dispatchEvent(new CustomEvent("harbor:active-profile-changed")));
  await picker.has("streams");
  assert.deepEqual(picker.knows(), THERE);
  assert.ok(picker.drawn.includes("two: not read yet"), picker.drawn.join("\n"));
  assert.ok(!picker.drawn.includes("two: details"), "no search with the add-ons of the last one");
});

test("news about the same person's account does not take the add-ons away", async (t) => {
  signedIn("streams");
  const picker = await opens(t);
  picker.drawn.length = 0;
  for (const event of ["harbor:nuvio-state-changed", "harbor:account-addons-arrived"])
    await act(() => window.dispatchEvent(new CustomEvent(event)));
  await until(() => picker.drawn.length > 1, "the news is heard");
  await act(() => new Promise((next) => setTimeout(next, 30)));
  assert.deepEqual([...new Set(picker.drawn)], ["one: streams"], "a search would start over");
});

test("the list of an account that answers late still reaches the picker", async (t) => {
  const account = signedIn("streams");
  account.hiccup = hiccups["an answer 503"];
  const picker = await opens(t);
  assert.deepEqual(picker.knows(), UNREAD);
  const { cachedUserAddons } = await import("@/lib/addons");
  await act(() => cachedUserAddons("made-up"));
  await picker.has("streams");
  assert.deepEqual(picker.knows(), THERE);
});
