import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";

const events: string[] = [];
(globalThis as any).window.dispatchEvent = (e: { type: string }) => {
  events.push(e.type);
  return true;
};

const SAVED = "harbor.nuvio.manifest_cache.v1.";
const CHANGED = "harbor:addons-changed";
let account: string[] = [];
let version = "1.0.0";
let online = true;
let manifestRequests = 0;
let running = 0;
let mostAtOnce = 0;
let answer: ((url: string) => unknown) | null = null;
const held = new Map<string, Promise<void>>();

const reply = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  headers: new Headers(),
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const manifest = (v: string) => ({
  id: "com.test.fixture",
  name: "Fixture",
  version: v,
  resources: ["stream"],
  types: ["movie"],
  catalogs: [],
});

(globalThis as any).fetch = async (input: any) => {
  const url = String(typeof input === "string" ? input : (input?.url ?? input));
  if (url.includes("/rest/v1/addons"))
    return reply(
      account.map((u, i) => ({ url: u, name: "Fixture", enabled: true, sort_order: i })),
    );
  if (url.endsWith("/manifest.json")) {
    manifestRequests += 1;
    mostAtOnce = Math.max(mostAtOnce, ++running);
    await (held.get(url) ?? new Promise((resolve) => setImmediate(resolve)));
    running -= 1;
    return online ? reply(answer?.(url) ?? manifest(version)) : reply({}, 503);
  }
  return reply([]);
};

const { saveNuvioState } = await import("@/lib/nuvio/nuvio-client");
const { fetchNuvioAddons } = await import("@/lib/nuvio/nuvio-sync");
const { fetchInstalledAddons, installAddon, installFromUrl, loadInstalled, uninstallAddon } =
  await import("@/lib/addon-store");
const { buildPickerConfigHash } = await import("@/lib/picker-cache");

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
const versions = async () => (await fetchNuvioAddons()).map((a) => a.manifest.version);

// Each test uses its own address, since refresh times are kept for the whole session.
let copies = 0;
function signIn(saved?: string): string {
  localStorage.clear();
  localStorage.setItem("harbor.account-provider", "nuvio");
  saveNuvioState({
    activeProfileIndex: 1,
    session: {
      access_token: "fixture",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "fixture",
      user: { id: "user-1", email: "test@example.com" } as any,
    },
    profiles: [
      {
        id: "p1",
        user_id: "user-1",
        profile_index: 1,
        name: "Primary",
        avatar_color_hex: "#1E88E5",
        uses_primary_addons: false,
      },
    ],
    lastSyncedAt: Date.now(),
  });
  const url = `https://addon-${++copies}.example/manifest.json`;
  account = [url];
  if (saved) localStorage.setItem(SAVED + url, JSON.stringify(manifest(saved)));
  version = "2.0.0";
  online = true;
  answer = null;
  manifestRequests = 0;
  mostAtOnce = 0;
  events.length = 0;
  return url;
}

function another(saved: string): string {
  const url = `https://addon-${++copies}.example/manifest.json`;
  account.push(url);
  localStorage.setItem(SAVED + url, JSON.stringify(manifest(saved)));
  return url;
}
const announced = () => events.filter((e) => e === CHANGED).length;

for (const [name, update] of [
  ["installFromUrl", (url: string) => installFromUrl(url)],
  ["installAddon", (url: string) => installAddon("com.test.fixture", url)],
] as const) {
  test(`${name}: an updated addon keeps its new version`, async () => {
    const url = signIn("1.0.0");
    await update(url);
    assert.deepEqual(
      (await fetchInstalledAddons()).map((a) => a.manifest.version),
      ["2.0.0"],
    );
    await settle();
    assert.equal(manifestRequests, 1, "the manifest it just fetched is not asked for again");
  });
}

test("a list still loading does not bring the old manifest back", async () => {
  const url = signIn("1.0.0");
  const slow = `https://addon-${++copies}.example/manifest.json`;
  let finishRefresh = () => {};
  let finishSlow = () => {};
  held.set(url, new Promise((resolve) => (finishRefresh = resolve)));
  held.set(slow, new Promise((resolve) => (finishSlow = resolve)));

  assert.deepEqual(await versions(), ["1.0.0"]);
  account = [url, slow];
  const loading = versions();
  await settle();
  finishRefresh();
  await settle();
  assert.equal(events.filter((e) => e === CHANGED).length, 1);
  const reloaded = versions();
  finishSlow();
  await loading;
  assert.deepEqual(await reloaded, ["2.0.0", "2.0.0"]);
});

test("an old saved manifest is used at once, then refreshed and announced once", async () => {
  signIn("1.0.0");
  assert.deepEqual(await versions(), ["1.0.0"], "opening a list never waits for the refresh");
  await settle();
  assert.equal(events.filter((e) => e === CHANGED).length, 1);
  assert.deepEqual(await versions(), ["2.0.0"]);
  await settle();
  assert.equal(manifestRequests, 1, "the reload it causes does not ask again");
  assert.equal(events.filter((e) => e === CHANGED).length, 1);
});

test("an unchanged manifest is refreshed quietly", async () => {
  signIn("2.0.0");
  await versions();
  await settle();
  assert.equal(manifestRequests, 1);
  assert.equal(events.includes(CHANGED), false);
});

test("an addon that is down keeps its saved manifest", async () => {
  const url = signIn("1.0.0");
  online = false;
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["1.0.0"]);
  assert.equal(JSON.parse(localStorage.getItem(SAVED + url)!).version, "1.0.0");
  assert.equal(events.includes(CHANGED), false);
  assert.equal(manifestRequests, 1, "it is not asked again on every read");
});

test("a new addon that is down is asked once per read", async () => {
  signIn();
  online = false;
  await fetchNuvioAddons();
  await settle();
  assert.equal(manifestRequests, 1);
  online = true;
  assert.deepEqual(await versions(), ["2.0.0"], "it is picked up as soon as it answers");
});

test("a long session picks up a later update", async (t: any) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  signIn("2.0.0");
  await versions();
  await settle();
  version = "3.0.0";
  t.mock.timers.tick(60 * 60_000);
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["3.0.0"]);
});

test("updating an addon while a list loads does not bring its old version back", async () => {
  const url = signIn("1.0.0");
  const slow = `https://addon-${++copies}.example/manifest.json`;
  let finishSlow = () => {};
  held.set(slow, new Promise((resolve) => (finishSlow = resolve)));
  account = [url, slow];
  const loading = versions();
  await settle();
  await installFromUrl(url);
  const reloaded = versions();
  finishSlow();
  await loading;
  assert.deepEqual(await reloaded, ["2.0.0", "2.0.0"]);
});

test("signing out during a refresh leaves nothing behind", async () => {
  const url = signIn("1.0.0");
  let finish = () => {};
  held.set(url, new Promise((resolve) => (finish = resolve)));
  await versions();
  localStorage.clear();
  saveNuvioState({ activeProfileIndex: 1, session: null, profiles: [], lastSyncedAt: null });
  finish();
  await settle();
  assert.equal(localStorage.getItem(SAVED + url), null);
  assert.equal(events.includes(CHANGED), false);
});

test("an answer from something else keeps the saved manifest", async () => {
  for (const other of [
    { id: "org.other.addon", name: "Domain for sale" },
    { id: "com.test.fixture", name: "Fixture", version: "2.0.0" },
  ]) {
    const url = signIn("1.0.0");
    answer = () => other;
    await versions();
    await settle();
    assert.equal(JSON.parse(localStorage.getItem(SAVED + url)!).version, "1.0.0");
    assert.equal(events.includes(CHANGED), false);
  }
});

test("another key order or a field Harbor does not read is not a change", async () => {
  signIn("1.0.0");
  answer = () => ({
    servedAt: Date.now(),
    ...Object.fromEntries(Object.entries(manifest("1.0.0")).reverse()),
  });
  await versions();
  await settle();
  assert.equal(manifestRequests, 1);
  assert.equal(events.includes(CHANGED), false);
});

test("an update that there is no room to save is still used, and announced once", async (t: any) => {
  const url = signIn("1.0.0");
  const write = localStorage.setItem.bind(localStorage);
  t.mock.method(localStorage, "setItem", (key: string, value: string) => {
    if (key === SAVED + url) throw new DOMException("The storage is full", "QuotaExceededError");
    write(key, value);
  });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["2.0.0"]);
  t.mock.timers.tick(60 * 60_000);
  await versions();
  await settle();
  assert.equal(manifestRequests, 2);
  assert.equal(announced(), 1);
});

test("an addon that was down for a moment is asked again within the hour", async (t: any) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  signIn("1.0.0");
  online = false;
  await versions();
  await settle();
  online = true;
  t.mock.timers.tick(5 * 60_000);
  await versions();
  await settle();
  assert.deepEqual(await versions(), ["2.0.0"]);
});

test("a slow addon does not hold back the news of the others", async (t: any) => {
  signIn("1.0.0");
  let finish = () => {};
  held.set(another("2.0.0"), new Promise((resolve) => (finish = resolve)));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await versions();
  await settle();
  t.mock.timers.tick(2_000);
  assert.equal(announced(), 1);
  finish();
  await settle();
  assert.equal(announced(), 1, "nothing else changed");
});

test("many addons are looked up a few at a time and announced together", async () => {
  signIn("1.0.0");
  for (let i = 0; i < 11; i++) another("1.0.0");
  await versions();
  await settle();
  await settle();
  assert.equal(manifestRequests, 12);
  assert.ok(mostAtOnce <= 4, `${mostAtOnce} at once`);
  assert.equal(announced(), 1);
});

for (const [name, nuvioCopy] of [
  ["follows", "1.0.0"],
  ["catches up when only the Nuvio copy was new", "2.0.0"],
] as const) {
  test(`the manifest kept with an installed addon ${name}`, async (t: any) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const url = signIn();
    version = "1.0.0";
    await installFromUrl(url);
    const kept = () => loadInstalled().map((a) => a.manifest?.version);
    assert.deepEqual(kept(), ["1.0.0"]);
    localStorage.setItem(SAVED + url, JSON.stringify(manifest(nuvioCopy)));
    events.length = 0;
    version = "2.0.0";
    t.mock.timers.tick(60 * 60_000);
    await versions();
    await settle();
    assert.deepEqual(kept(), ["2.0.0"]);
    assert.equal(announced(), 1);
  });
}

test("a removed addon leaves no manifest, not even one still on its way", async () => {
  const url = signIn("1.0.0");
  let finish = () => {};
  held.set(url, new Promise((resolve) => (finish = resolve)));
  await versions();
  await uninstallAddon("com.test.fixture", url);
  assert.equal(localStorage.getItem(SAVED + url), null);
  finish();
  await settle();
  assert.equal(localStorage.getItem(SAVED + url), null);
});

test("sources kept from before an addon was updated are not shown for it", () => {
  const key = (addon: object) =>
    buildPickerConfigHash({
      addons: [{ transportUrl: "https://a.example/manifest.json", manifest: addon as any }],
      debridAccounts: [],
      scraperKeys: [],
      filterMode: "strict",
    });
  assert.equal(key(manifest("1.0.0")), key(manifest("1.0.0")));
  assert.notEqual(key(manifest("1.0.0")), key(manifest("2.0.0")));
  assert.notEqual(
    key(manifest("1.0.0")),
    key({ ...manifest("1.0.0"), types: ["movie", "series"] }),
  );
});
