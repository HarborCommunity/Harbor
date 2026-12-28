import assert from "node:assert/strict";
import test from "node:test";
import { act } from "./helpers/picker-dom.tsx";
import { settle } from "./helpers/window-keys.tsx";
import { openWithNuvio } from "./helpers/harbor-page.tsx";

const { useSettings } = await import("@/lib/settings");
const { loadEffective, readActiveSource } = await import("@/lib/settings/profile-store");
const { NuvioProfilesTab } = await import("@/views/settings/account/nuvio-profiles-tab");

/** What Harbor has when it is started again. */
const nextStart = () => {
  const { profileId, linked } = readActiveSource();
  return loadEffective(profileId, linked);
};

test("the profiles of Nuvio share their settings, and nothing on their page parts them", async () => {
  let update!: ReturnType<typeof useSettings>["update"];
  function Page() {
    ({ update } = useSettings());
    return <NuvioProfilesTab />;
  }
  const view = await openWithNuvio(<Page />);
  try {
    const buttons = [...document.querySelectorAll<HTMLElement>("button")];
    assert.ok(buttons.length > 5, "the page is there");
    // Whoever chose this had their next settings saved where the next start does not look.
    const own = buttons.find((button) => button.textContent === "Independent");
    await act(() => own?.click());
    await act(() => update({ svpVpyPath: "changed" }));
    await settle();
    assert.equal(nextStart().svpVpyPath, "changed");
    assert.equal(own, undefined);
  } finally {
    await view.unmount();
  }
});
