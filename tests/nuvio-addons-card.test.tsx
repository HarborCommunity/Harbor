import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { act } from "./helpers/picker-dom.tsx";
import { settle } from "./helpers/window-keys.tsx";
import {
  addon,
  answersWith,
  hiccups,
  holds,
  inNuvio,
  signedIn,
  signedOut,
  url,
} from "./helpers/addon-accounts.ts";

const { changeSession } = await import("@/lib/auth");
const { recordNuvioAddons, recordStremioAddons, resolveAddonOrigin } =
  await import("@/lib/nuvio/nuvio-addon-registry");
const { signOutNuvio } = await import("@/lib/nuvio/nuvio-auth");
const { clearCachedNuvioAddons } = await import("@/lib/nuvio/nuvio-sync");
const { NuvioSyncedAddonsCard } = await import("@/views/settings/account/nuvio-synced-addons-card");

const origins = (...ids: string[]) => ids.map((id) => resolveAddonOrigin(url(id)));
const says = () => document.body.textContent!;

/** In both accounts, with the card open, which reads their lists as it opens. */
async function opensCard(
  t: TestContext,
  { stremio, nuvio }: { stremio: string[]; nuvio: string[] },
  before: () => void = () => {},
) {
  const page = await openHarbor(<NuvioSyncedAddonsCard />, () => {
    clearCachedNuvioAddons();
    inNuvio(nuvio, []).list = stremio.map(addon);
    recordStremioAddons([]);
    recordNuvioAddons([]);
    before();
  });
  t.after(page.unmount);
  await settle();
  await settle();
}

test("the Nuvio card of the settings notes whose add-ons it has read", async (t) => {
  await opensCard(t, { stremio: ["films", "shared"], nuvio: ["streams", "shared"] });
  assert.deepEqual(origins("films", "streams", "shared"), ["stremio", "nuvio", "both"]);
  assert.equal(resolveAddonOrigin("streams"), "nuvio", "by its id too");
});

const accounts = {
  Nuvio: ["/rest/v1/addons?", "streams", signOutNuvio],
  Stremio: ["/addonCollectionGet", "films", () => changeSession("one", null)],
} as const;
for (const [name, [part, id, signOut]] of Object.entries(accounts))
  test(`that card leaves no addresses here after signing out of ${name} meanwhile`, async (t) => {
    let list!: ReturnType<typeof holds>;
    await opensCard(t, { stremio: ["films"], nuvio: ["streams"] }, () => (list = holds(part)));
    await act(signOut);
    list.letGo();
    await settle();
    await settle();
    assert.deepEqual(origins(id), ["custom"]);
  });

test("that card is done although an add-on's server does not answer", async (t) => {
  let server!: ReturnType<typeof holds>;
  await opensCard(
    t,
    { stremio: [], nuvio: ["streams"] },
    () => (server = holds("streams.example")),
  );
  const shown = says();
  server.letGo();
  await settle();
  assert.match(shown, /1addon synced/);
  assert.doesNotMatch(shown, /Syncing/);
});

const starts = {
  "lets go of the notes of a Stremio account that was left earlier": [signedOut, false],
  "keeps the notes of a Stremio account that is signed in": [signedIn, true],
} as const;
for (const [what, [who, stays]] of Object.entries(starts))
  test(`Harbor ${what} as it opens`, async (t) => {
    const noted = () =>
      JSON.parse(localStorage.getItem("harbor.addon_origins.stremio.v1") ?? "[]").length > 0;
    let before = false;
    const page = await openHarbor(<p />, () => {
      who();
      recordStremioAddons([addon("films")]);
      before = noted();
    });
    t.after(page.unmount);
    assert.equal(before, true);
    assert.equal(noted(), stays);
  });

test("that card asks to connect once Nuvio is signed out of", async (t) => {
  await opensCard(t, { stremio: [], nuvio: ["streams"] });
  assert.match(says(), /1addon synced/);
  await act(signOutNuvio);
  await settle();
  assert.match(says(), /Connect your Nuvio account first/);
});

test("that card keeps what was noted of a Stremio account that does not answer", async (t) => {
  await opensCard(t, { stremio: [], nuvio: ["streams"] }, () => {
    recordStremioAddons([addon("films")]);
    answersWith((address, others) =>
      address.includes("/addonCollectionGet") ? hiccups["an answer 503"]() : others(),
    );
  });
  assert.deepEqual(origins("films", "streams"), ["stremio", "nuvio"]);
});
