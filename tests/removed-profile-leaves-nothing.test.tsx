import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

test("what a profile has searched and watched elsewhere goes with the profile", async () => {
  await withDomPage(async ({ window, render, act }) => {
    const g = globalThis as Record<string, unknown>;
    const before = { localStorage: g.localStorage, CustomEvent: g.CustomEvent };
    Object.assign(g, { localStorage: window.localStorage, CustomEvent: window.CustomEvent });
    try {
      const profile = { avatar: null, color: "#fff", passwordHash: null, createdAt: 1, kid: null };
      window.localStorage.setItem(
        "harbor.profiles.v1",
        JSON.stringify({
          activeId: "first",
          profiles: [
            { ...profile, id: "first", name: "First", isPrimary: true },
            { ...profile, id: "second", name: "Second", isPrimary: false },
          ],
        }),
      );
      const lists = [
        "harbor.search.recent.",
        "harbor.feed.external-watched.v2.",
        "harbor.trakt.watched.v1.",
      ];
      for (const list of lists)
        for (const id of ["first", "second"]) window.localStorage.setItem(list + id, "[]");
      const { ProfilesProvider, useProfiles } = evaluateModule(
        "src/lib/profiles.tsx",
        quietImports({
          "./active-profile-id": evaluateModule("src/lib/active-profile-id.ts", {}),
          "./nuvio/nuvio-client": { loadNuvioState: () => ({ profiles: [] }) },
        }),
      );
      let deleteProfile: (id: string) => void = () => {};
      const Reader = () => {
        ({ deleteProfile } = useProfiles());
        return null;
      };
      await render(
        <ProfilesProvider>
          <Reader />
        </ProfilesProvider>,
      );
      await act(() => deleteProfile("second"));
      const left = lists.flatMap((list) =>
        ["first", "second"].filter((id) => window.localStorage.getItem(list + id)),
      );
      assert.deepEqual(left, ["first", "first", "first"]);
    } finally {
      Object.assign(g, before);
    }
  });
});
