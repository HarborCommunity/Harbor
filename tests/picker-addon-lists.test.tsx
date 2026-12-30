import { act, draw } from "./helpers/picker-dom.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { useState } from "react";
import {
  ACCOUNT,
  addon,
  answersWith,
  hiccups,
  holds,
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
const {
  answeredNuvioAddons,
  clearCachedNuvioAddons,
  addAddonToNuvio,
  fetchNuvioAddons,
  pullAddonsFromNuvio,
  readCachedNuvioAddons,
} = await import("@/lib/nuvio/nuvio-sync");
const { recordNuvioAddons, recordStremioAddons, resolveAddonOrigin } =
  await import("@/lib/nuvio/nuvio-addon-registry");
const { changeSession } = await import("@/lib/auth");
const { signOutNuvio } = await import("@/lib/nuvio/nuvio-auth");
const { loadNuvioState, saveNuvioState } = await import("@/lib/nuvio/nuvio-client");
const { changeOfNuvioSlots, clearNuvioSlot } = await import("@/lib/nuvio/nuvio-slot");
const { useAddons } = await import("@/views/play-picker/use-addons");

type Found = ReturnType<typeof useAddons>;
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
  let changes: (more: Partial<typeof settings>) => void = () => {};
  const drawn: string[] = [];
  const Picker = () => {
    const [who, setWho] = useState(authKey);
    const [chosen, setChosen] = useState(settings);
    signsIn = setWho;
    changes = (more) => setChosen({ ...chosen, ...more });
    found = useAddons(who, chosen);
    drawn.push(`${whoIsThere()}: ${names() ?? "not read yet"}`);
    return null;
  };
  const names = () => found.addons?.map((a) => a.manifest.id).join(" ");
  const page = await draw(<Picker />);
  t.after(page.unmount);
  await until(() => found.addons !== null, "the lists are read");
  return {
    names,
    ranOut: () => found.signInRanOut,
    /** Whose picker showed which add-ons, each time it was drawn. */
    drawn,
    knows: () => ({ none: found.noStreamAddon, unread: found.unreadAddons }),
    signsIn: (who: string) => act(() => signsIn(who)),
    addons: () => found.addons,
    readsAgain: () => act(() => (found.readAgain(), settled())),
    changes: (more: Partial<typeof settings>) => act(() => (changes(more), settled())),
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
  assert.deepEqual(older.knows(), UNREAD, "also when one of them was asked");
});

test("nor is one whose sign-in ran out by itself", async (t) => {
  nuvio(["streams"], ["streams"]);
  assert.equal((await opens(t)).ranOut(), false);
  saveNuvioState({ ...loadNuvioState(), session: null });
  const mine = await opens(t);
  assert.deepEqual([mine.knows(), mine.ranOut()], [UNREAD, true]);
  assert.equal(mine.names(), "streams", "what is known of it is searched");
  localStorage.setItem("harbor.account-provider", "stremio");
  const other = await opens(t);
  assert.deepEqual(other.knows(), MISSING, "Stremio is in use and Nuvio not asked");
  assert.equal(other.ranOut(), false);
  await other.changes({ nuvioAddonMode: "combined" });
  assert.deepEqual([other.knows(), other.ranOut()], [THERE, false], "nor does it search Nuvio's");
  await signOutNuvio();
  const picker = await opens(t);
  await picker.changes({ nuvioAddonMode: "combined" });
  assert.deepEqual(picker.knows(), MISSING, "after signing out there is no account");
});

test("somebody who never signed in to Nuvio has no sign-in that ran out", async (t) => {
  nuvio([]);
  await signOutNuvio();
  localStorage.setItem("harbor.account-provider", "nuvio");
  const picker = await opens(t);
  assert.deepEqual([picker.knows(), picker.ranOut()], [MISSING, false]);
});

test("with Stremio in use a Nuvio that does not answer is not waited for, nor called empty", async (t) => {
  nuvio([]);
  nuvioIsDown();
  localStorage.setItem("harbor.account-provider", "stremio");
  const picker = await opens(t);
  await picker.changes({ nuvioAddonMode: "combined" });
  assert.deepEqual(picker.knows(), THERE);
  saveNuvioState({ ...loadNuvioState(), session: null });
  await picker.readsAgain();
  assert.deepEqual([picker.knows(), picker.ranOut()], [THERE, false], "nor without a sign-in");
});

test("a sign-in that runs out is not the reason while something else may answer", async (t) => {
  nuvio(["streams"], ["streams"]);
  answersWith((address, others) =>
    address === url("streams") ? new Response("", { status: 503 }) : others(),
  );
  saveNuvioState({ ...loadNuvioState(), session: null });
  const picker = await opens(t);
  assert.deepEqual([picker.knows(), picker.ranOut()], [UNREAD, false]);
});

test("a sign-in that runs out while the list is read is noticed", async (t) => {
  nuvio(["streams"], ["streams"]);
  answersWith((address, others) =>
    address.includes("/auth/v1/token")
      ? new Response("", { status: 400 })
      : address.includes("/rest/v1/addons?")
        ? new Response("", { status: 401 })
        : others(),
  );
  const picker = await opens(t);
  assert.equal(loadNuvioState().session, null);
  assert.deepEqual([picker.knows(), picker.ranOut()], [UNREAD, true]);
});

test("a sign-in that runs out takes the add-ons neither from the catalogs nor from the subtitles", async () => {
  const { gatherCatalogAddons } = await import("@/lib/addons");
  const { fetchInstalledAddons } = await import("@/lib/addon-store");
  const { gatherSubtitleAddons } = await import("@/lib/subtitles/addon-source");
  nuvio(["subtitles"], ["subtitles"]);
  answersWith((address, others) => {
    const { manifest } = addon("subtitles");
    return address === url("subtitles")
      ? Response.json({ ...manifest, resources: ["subtitles"] })
      : others();
  });
  saveNuvioState({ ...loadNuvioState(), session: null });
  const readers = { gatherCatalogAddons, fetchInstalledAddons, gatherSubtitleAddons };
  for (const [name, read] of Object.entries(readers)) {
    const found = (await read(null)).map((a) => a.manifest.id);
    assert.deepEqual(found, ["subtitles"], name);
  }
  await signOutNuvio();
  assert.deepEqual(await fetchNuvioAddons(), [], "signing out does");
});

test("showing or hiding adult content reads the lists again", async (t) => {
  const account = signedIn("streams");
  const made = addon("hentai");
  account.list = [...account.list, made];
  const picker = await opens(t);
  assert.equal(picker.names(), "streams");
  await picker.changes({ hideContent: { ...settings.hideContent, adult: false } });
  assert.equal(picker.names(), "streams hentai");
});

test("a Stremio account that is not asked keeps its notes", async (t) => {
  t.after(() => recordStremioAddons([]));
  nuvio([]);
  recordStremioAddons([addon("films")], "u");
  await opens(t);
  assert.equal(resolveAddonOrigin(url("films")), "stremio");
});

test("lists that are read again start no new search unless something changed", async (t) => {
  t.after(() => recordStremioAddons([]));
  signedIn("streams");
  const picker = await opens(t);
  let before = picker.addons();
  const isSame = () => {
    const now = picker.addons();
    const same = now === before;
    before = now;
    return same;
  };
  await picker.readsAgain();
  assert.equal(isSame(), true);
  await picker.changes({ tmdbKey: "another" });
  assert.equal(isSame(), false, "the plugins look with that key");
  storeHere("one", addon("more"));
  await picker.readsAgain();
  await picker.has("streams more");
  assert.equal(isSame(), false);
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

const placeChanges = {
  emptied: () => clearNuvioSlot(1),
  changed: () => changeOfNuvioSlots(1, 2).move(),
};

test("an answer from before a Nuvio profile's place was emptied or changed is not kept", async () => {
  for (const [what, change] of Object.entries(placeChanges)) {
    clearCachedNuvioAddons();
    nuvio(["streams"]);
    recordNuvioAddons([]);
    const list = holds("/rest/v1/addons?");
    const reading = fetchNuvioAddons();
    await settled();
    change();
    list.letGo();
    assert.deepEqual(await reading, [], what);
    assert.equal(answeredNuvioAddons(), null, what);
    assert.deepEqual(readCachedNuvioAddons(1), [], what);
    assert.equal(resolveAddonOrigin(url("streams")), "custom", what);
  }
});

test("nor are the add-ons of a list that came just before that", async () => {
  for (const [what, change] of Object.entries(placeChanges)) {
    clearCachedNuvioAddons();
    nuvio(["streams"]);
    recordNuvioAddons([]);
    const manifest = holds(url("streams"));
    const reading = fetchNuvioAddons();
    await settled();
    assert.equal(answeredNuvioAddons()?.length, 1, "the list is there, its add-on is not");
    change();
    manifest.letGo();
    assert.deepEqual(await reading, [], what);
    assert.equal(resolveAddonOrigin(url("streams")), "custom", what);
  }
});

test("an add-on on its way to a place that was emptied does not stay here", async () => {
  clearCachedNuvioAddons();
  nuvio([]);
  const push = holds("/rpc/sync_push_addons");
  const adding = addAddonToNuvio(1, { url: url("streams"), name: "streams" });
  await settled();
  clearNuvioSlot(1);
  push.letGo();
  await adding;
  assert.deepEqual(readCachedNuvioAddons(1), []);
});

test("whoever gets that place does not wait for the list of the one before", async () => {
  for (const [what, change] of Object.entries(placeChanges)) {
    clearCachedNuvioAddons();
    nuvio(["streams"]);
    const list = holds("/rest/v1/addons?");
    const before = fetchNuvioAddons();
    await settled();
    change();
    assert.equal((await fetchNuvioAddons()).length, 1, what);
    list.letGo();
    await before;
    assert.equal(answeredNuvioAddons()?.length, 1, what);
  }
});

test("a request from before signing out that fails late says nothing of the account now", async () => {
  clearCachedNuvioAddons();
  nuvio(["streams"]);
  const list = holds("/rest/v1/addons?");
  const before = pullAddonsFromNuvio(1);
  await settled();
  clearCachedNuvioAddons();
  await pullAddonsFromNuvio(1);
  assert.equal(answeredNuvioAddons()?.length, 1);
  list.fail();
  await before;
  assert.equal(answeredNuvioAddons()?.length, 1);
});

test("a list that arrives after signing out of Stremio leaves no addresses here", async (t) => {
  signedIn("streams");
  recordStremioAddons([]);
  recordNuvioAddons([]);
  const list = holds("/addonCollectionGet");
  const opening = opens(t);
  await settled();
  changeSession("one", null);
  list.letGo();
  await opening;
  assert.equal(resolveAddonOrigin(url("streams")), "custom");
});

test("a status card known so far does not stand in for a Nuvio list that did not come", async (t) => {
  clearCachedNuvioAddons();
  nuvio(["aiostatus"], ["aiostatus"]);
  nuvioIsDown();
  assert.deepEqual((await opens(t)).knows(), UNREAD);
});

test("an entry with an odd name or a blank address does not stop the picker", async (t) => {
  clearCachedNuvioAddons();
  nuvio([]);
  const entries = [
    { url: url("gone"), name: 7 },
    { url: "   ", name: "blank" },
  ];
  answersWith((address, others) => {
    if (address.includes("/rest/v1/addons?")) return Response.json(entries);
    return address === url("gone") ? new Response("", { status: 503 }) : others();
  });
  const picker = await opens(t);
  assert.equal(picker.names(), url("gone"));
  assert.deepEqual(
    answeredNuvioAddons()?.map((a) => a.manifest.name),
    ["Addon"],
  );
});

test("a stored list that is none does not count as unread for ever", async (t) => {
  signedOut();
  localStorage.setItem("harbor.installed-addons.one", "{}");
  assert.deepEqual((await opens(t, null)).knows(), MISSING);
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
  assert.equal((await opens(t)).names(), "streams");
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

test("the addresses of a Nuvio profile's add-ons go with its place", async () => {
  clearCachedNuvioAddons();
  nuvio(["streams"]);
  recordStremioAddons([]);
  recordNuvioAddons([]);
  await fetchNuvioAddons();
  assert.equal(resolveAddonOrigin(url("streams")), "nuvio");
  clearNuvioSlot(1);
  assert.equal(resolveAddonOrigin(url("streams")), "custom");
  const kept = Object.keys(localStorage).filter((name) =>
    localStorage.getItem(name)!.includes("streams.example"),
  );
  assert.deepEqual(kept, []);
});
