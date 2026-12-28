import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";
import "./_indexeddb-stub.ts";
import "./helpers/harbor-page.tsx";
import { act } from "./helpers/picker-dom.tsx";
import { settle } from "./helpers/window-keys.tsx";

const { createRoot } = await import("react-dom/client");
const { inApp } = await import("./helpers/in-app.tsx");
const { activeProfileId } = await import("@/lib/active-profile-id");
const { listExternalCw } = await import("@/lib/feed/external-cw");
const { getUiLanguage } = await import("@/lib/i18n");
const { writeSettingsFor } = await import("@/lib/layout-sync/store");
const { patchSyncStatus } = await import("@/lib/profile-sync/status");
const { useSettings } = await import("@/lib/settings");
const { CORE_SETTINGS, withoutCore } = await import("@/lib/settings-sync/core-lock");
const { prefsSection } = await import("@/lib/settings-sync/platform");
const { writeRemotePrefs } = await import("@/lib/settings-sync/prefs-sections");
const { settingsOwner } = await import("@/lib/layout-sync/owner");
const { setMapping } = await import("@/lib/profile-sync/id-map");
const { markHydrated } = await import("@/lib/profile-sync/revs");
const { docKey } = await import("@/lib/profile-sync/sections");
const { SETTING_SCOPES } = await import("@/lib/settings-sync/scopes");
const { setSession } = await import("@/lib/trakt/session");
const { LanguageStep } = await import("@/components/onboarding/language-step");
const { DisplayLanguageSection } =
  await import("@/views/settings/language-panel/display-language-section");
const { HomeTab } = await import("@/views/settings/library-panel/home-tab");
const { RegionField, applyLocaleCascade } = await import("@/views/settings/region-cascade");
const { localeForRegion } = await import("@/lib/region/locale-map");

let now!: ReturnType<typeof useSettings>;
function Read() {
  now = useSettings();
  return null;
}

/** Harbor on a phone that leaves the core settings to the computer. Locked once sync is armed. */
async function phone(t: TestContext, part?: ReactNode) {
  const agent = Object.getOwnPropertyDescriptor(navigator, "userAgent");
  Object.defineProperty(navigator, "userAgent", { configurable: true, value: "iPhone" });
  localStorage.clear();
  const page = createRoot(document.getElementById("root")!);
  t.after(async () => {
    await act(() => page.unmount());
    patchSyncStatus({ armed: false });
    if (agent) Object.defineProperty(navigator, "userAgent", agent);
    else delete (navigator as { userAgent?: string }).userAgent;
  });
  await act(() =>
    page.render(
      inApp(
        <>
          <Read />
          {part}
        </>,
      ),
    ),
  );
  await settle();
  await act(() => now.update({ coreFromComputer: true }));
  computer({ theme: "harbor" });
}
/** What the account holds of a computer: nothing on an account that only has a phone. */
function computer(fields: Record<string, unknown>) {
  const profile = settingsOwner(activeProfileId());
  setMapping(profile, "sync-id");
  markHydrated(docKey(prefsSection("phone"), "sync-id"));
  writeRemotePrefs(profile, "desktop", { v: 1, fields } as Parameters<typeof writeRemotePrefs>[2]);
}
const lock = (armed = true) => act(() => patchSyncStatus({ armed }));

async function press(selector: string, text: string) {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].find((el) =>
    `${el.getAttribute("aria-label") ?? ""} ${el.textContent}`.includes(text),
  );
  assert.ok(found, `${selector} with "${text}"`);
  await act(() => found.click());
}

test("only settings that every device shares can be left to the computer", () => {
  assert.ok(CORE_SETTINGS.length > 0);
  for (const key of CORE_SETTINGS) assert.equal(SETTING_SCOPES[key], "shared", key);
  // Things made while using Harbor stay changeable on the phone.
  for (const key of ["customLists", "libraryGroups", "catalogsPinned", "hideContent"] as const)
    assert.ok(!CORE_SETTINGS.includes(key), key);
});

test("a phone that follows the computer keeps core settings and still changes its own", async (t) => {
  await phone(t);
  const both = async (hideSpoilers: boolean, uiScale: number) => {
    let accepted: boolean | undefined;
    await act(() => void (accepted = now.update({ hideSpoilers, uiScale })));
    return accepted;
  };
  const read = () => [now.settings.hideSpoilers, now.settings.uiScale];

  assert.equal(await both(true, 1.1), true);
  assert.deepEqual(read(), [true, 1.1], "without account sync nothing is locked");

  await lock();
  assert.equal(await both(false, 1.2), false);
  assert.deepEqual(read(), [true, 1.1], "a change with a locked part is refused as a whole");
  await act(() => now.update({ uiScale: 1.2 }));
  assert.deepEqual(read(), [true, 1.2], "a change of its own still works");
  const { netflix } = now.settings.streaming;
  await act(() => now.toggleStreaming("netflix"));
  assert.equal(now.settings.streaming.netflix, netflix);

  await act(() => void writeSettingsFor(activeProfileId(), { hideSpoilers: false }));
  assert.deepEqual(read(), [false, 1.2], "what the computer sends still arrives");

  await act(() => now.update({ coreFromComputer: false }));
  assert.equal(await both(true, 1.3), true);
  assert.deepEqual(read(), [true, 1.3]);
});

test("a paired computer still changes them on the phone", async (t) => {
  await phone(t);
  await lock();
  assert.equal(now.update({ hideSpoilers: true }), false);
  let accepted: boolean | undefined;
  await act(() => void (accepted = now.update({ hideSpoilers: true }, "byDevice")));
  assert.equal(accepted, true);
  assert.equal(now.settings.hideSpoilers, true);
});

test("without a computer on the account nothing is locked", async (t) => {
  await phone(t);
  await lock();
  computer({});
  await act(() => now.update({ hideSpoilers: true }));
  assert.equal(now.settings.hideSpoilers, true);
});

test("what the remote page copies by itself keeps the parts that are not locked", () => {
  const { tmdbKey } = withoutCore({ tmdbKey: "k", tmdbLanguage: "de", translateTitles: true });
  assert.equal(tmdbKey, "k");
  assert.deepEqual(Object.keys(withoutCore({ tmdbLanguage: "de" })), []);
});

for (const [name, part] of [
  ["the language page", <DisplayLanguageSection />],
  ["the first steps", <LanguageStep />],
] as const)
  test(`a refused language does not change the app from ${name}`, async (t) => {
    await phone(t, part);
    await lock();
    await press("button", "Deutsch");
    assert.equal(now.settings.uiLanguage, "en");
    assert.equal(getUiLanguage(), "en");
    await lock(false);
    await press("button", "Deutsch");
    assert.equal(getUiLanguage(), "de");
    await act(() => now.update({ uiLanguage: "en" }));
  });

test("a refused region changes no language and asks nothing", async (t) => {
  await phone(t, <RegionField />);
  await lock();
  await act(() => applyLocaleCascade(now.update, localeForRegion("ES"), now.settings));
  assert.equal(getUiLanguage(), "en");
  const pickSpain = async () => {
    await press("button", "Region");
    await press('[role="option"]', "Spain");
  };
  await pickSpain();
  assert.equal(now.settings.region, "US");
  assert.equal(document.querySelector('[role="dialog"]'), null);
  await lock(false);
  await pickSpain();
  assert.equal(now.settings.region, "ES");
  assert.ok(document.querySelector('[role="dialog"]'));
});

test("a refused Continue Watching source does not show up", async (t) => {
  await phone(t, <HomeTab />);
  const at = new Date().toISOString();
  const film = {
    _id: "tt0000001",
    type: "movie",
    name: "A film",
    external: "trakt",
    removed: false,
    temp: false,
    _ctime: at,
    _mtime: at,
    state: { lastWatched: at, timeOffset: 500, duration: 1000 },
  };
  localStorage.setItem("harbor.trakt.playback_items.v2.someone", JSON.stringify([film]));
  await act(() =>
    setSession({
      accessToken: "a",
      refreshToken: "r",
      createdAt: Math.floor(Date.now() / 1000),
      expiresIn: 7_776_000,
      username: "someone",
    }),
  );
  t.after(() => act(() => setSession(null)));
  await lock();
  await press("button", "Trakt progress");
  assert.equal(now.settings.cwSources.trakt, false);
  assert.deepEqual(listExternalCw(), []);
  await lock(false);
  await press("button", "Trakt progress");
  assert.equal(now.settings.cwSources.trakt, true);
  assert.equal(listExternalCw().length, 1);
});
