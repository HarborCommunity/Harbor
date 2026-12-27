import assert from "node:assert/strict";
import test from "node:test";
import "./_indexeddb-stub.ts";
import "./helpers/harbor-page.tsx";
import { act } from "./helpers/picker-dom.tsx";
import { settle } from "./helpers/window-keys.tsx";

const { createRoot } = await import("react-dom/client");
const { inApp } = await import("./helpers/in-app.tsx");
const { activeProfileId } = await import("@/lib/active-profile-id");
const { writeSettingsFor } = await import("@/lib/layout-sync/store");
const { patchSyncStatus } = await import("@/lib/profile-sync/status");
const { useSettings } = await import("@/lib/settings");
const { CORE_SETTINGS } = await import("@/lib/settings-sync/core-lock");
const { SETTING_SCOPES } = await import("@/lib/settings-sync/scopes");

test("only settings that every device shares can be left to the computer", () => {
  assert.ok(CORE_SETTINGS.length > 0);
  for (const key of CORE_SETTINGS) assert.equal(SETTING_SCOPES[key], "shared", key);
  // Things made while using Harbor stay changeable on the phone.
  for (const key of ["customLists", "libraryGroups", "catalogsPinned", "hideContent"] as const)
    assert.ok(!CORE_SETTINGS.includes(key), key);
});

test("a phone that follows the computer keeps core settings and still changes its own", async (t) => {
  const agent = Object.getOwnPropertyDescriptor(navigator, "userAgent");
  Object.defineProperty(navigator, "userAgent", { configurable: true, value: "iPhone" });
  localStorage.clear();
  let now!: ReturnType<typeof useSettings>;
  function Page() {
    now = useSettings();
    return null;
  }
  const page = createRoot(document.getElementById("root")!);
  await act(() => page.render(inApp(<Page />)));
  await settle();
  t.after(async () => {
    await act(() => page.unmount());
    patchSyncStatus({ armed: false });
    if (agent) Object.defineProperty(navigator, "userAgent", agent);
    else delete (navigator as { userAgent?: string }).userAgent;
  });
  const both = (hideSpoilers: boolean, uiScale: number) =>
    act(() => now.update({ hideSpoilers, uiScale }));
  const read = () => [now.settings.hideSpoilers, now.settings.uiScale];

  await act(() => now.update({ coreFromComputer: true }));
  await both(true, 1.1);
  assert.deepEqual(read(), [true, 1.1], "without account sync nothing is locked");

  await act(() => patchSyncStatus({ armed: true }));
  await both(false, 1.2);
  assert.deepEqual(read(), [true, 1.2]);
  const { netflix } = now.settings.streaming;
  await act(() => now.toggleStreaming("netflix"));
  assert.equal(now.settings.streaming.netflix, netflix);

  await act(() => void writeSettingsFor(activeProfileId(), { hideSpoilers: false }));
  assert.deepEqual(read(), [false, 1.2], "what the computer sends still arrives");

  await act(() => now.update({ coreFromComputer: false }));
  await both(true, 1.3);
  assert.deepEqual(read(), [true, 1.3]);
});
