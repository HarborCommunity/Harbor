import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

type Profiles = {
  deleteProfile: (id: string) => void;
  selectProfile: (id: string) => void;
  updateProfile: (id: string, change: { name: string }) => void;
};

/** Harbor with two profiles, the first one its own, and `open` the one that is in use. */
async function withTwoProfiles(
  open: string,
  run: (page: {
    window: Window;
    profiles: () => Profiles;
    act: (work: () => void) => Promise<void>;
  }) => Promise<void>,
) {
  await withDomPage(async ({ window, render, act }) => {
    const g = globalThis as Record<string, unknown>;
    const before = { localStorage: g.localStorage, CustomEvent: g.CustomEvent };
    Object.assign(g, { localStorage: window.localStorage, CustomEvent: window.CustomEvent });
    try {
      const profile = { avatar: null, color: "#fff", passwordHash: null, createdAt: 1, kid: null };
      window.localStorage.setItem(
        "harbor.profiles.v1",
        JSON.stringify({
          activeId: open,
          profiles: [
            { ...profile, id: "first", name: "First", isPrimary: true },
            { ...profile, id: "second", name: "Second", isPrimary: false },
          ],
        }),
      );
      const { ProfilesProvider, useProfiles } = evaluateModule(
        "src/lib/profiles.tsx",
        quietImports({
          "./active-profile-id": evaluateModule("src/lib/active-profile-id.ts", {}),
          "./nuvio/nuvio-client": { loadNuvioState: () => ({ profiles: [] }) },
          "./storage-recovery": {
            persistCritical: (key: string, value: string) =>
              window.localStorage.setItem(key, value),
          },
        }),
      );
      let now: Profiles;
      const Reader = () => {
        now = useProfiles();
        return null;
      };
      await render(
        <ProfilesProvider>
          <Reader />
        </ProfilesProvider>,
      );
      await run({ window, profiles: () => now, act });
    } finally {
      Object.assign(g, before);
    }
  });
}

test("what a profile has searched, watched on Trakt and rated goes with the profile", async () => {
  await withTwoProfiles("first", async ({ window, profiles, act }) => {
    const names = (id: string) => [
      `harbor.search.recent.${id}`,
      `harbor.trakt.watched.v1.${id}`,
      `harbor.ratings.${id}`,
      `harbor.ratings.of.${id}.one-account`,
      `harbor.ratings.of.${id}.another-account`,
    ];
    const all = ["first", "second"].flatMap(names);
    for (const name of all) window.localStorage.setItem(name, "[]");
    await act(() => profiles().deleteProfile("second"));
    const left = all.filter((name) => window.localStorage.getItem(name));
    assert.deepEqual(left, names("first"));
  });
});

test("Harbor hears once who is open now, also when the open profile was removed", async () => {
  await withTwoProfiles("second", async ({ window, profiles, act }) => {
    const heard: unknown[] = [];
    window.addEventListener("harbor:active-profile-changed", (event) => {
      const stored = JSON.parse(window.localStorage.getItem("harbor.profiles.v1")!).activeId;
      heard.push([(event as CustomEvent).detail.id, stored]);
    });
    await act(() => profiles().selectProfile("first"));
    await act(() => profiles().selectProfile("second"));
    assert.deepEqual(heard.splice(0), [
      ["first", "first"],
      ["second", "second"],
    ]);
    await act(() => profiles().deleteProfile("second"));
    await act(() => profiles().updateProfile("first", { name: "Alone" }));
    assert.deepEqual(heard, [["first", "first"]]);
  });
});
