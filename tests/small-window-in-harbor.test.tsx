import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { desktopWindows } from "./helpers/desktop-windows.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Settings } from "../src/lib/settings/types.ts";

const { setWindowFullscreen } = await import("../src/lib/fullscreen-state.ts");
const { closeLeaveConfirm, getLeaveConfirm } = await import("../src/lib/player/leave-confirm.ts");

const OWN = "1600x1000";
const SMALL = "480x320";
const SCREEN = "1920x1080";
const EXIT = "Exit Picture in Picture";

/** The first episode, playing in the small window. */
async function playsSmall(
  t: TestContext,
  settings: Partial<Settings> = {},
  { filledTheScreen = false } = {},
) {
  const windows = desktopWindows(OWN, SMALL, SCREEN);
  const desktop = { ...windows.does, mpv_probe: () => ({ available: true }) };
  const harbor = await wholeHarbor(t, desktop, settings);
  await harbor.wants(1);
  await harbor.finds();
  await harbor.runs();
  if (filledTheScreen) {
    await harbor.press("f");
    assert.equal(windows.size(), SCREEN);
  }
  await harbor.press("u");
  assert.equal(windows.size(), SMALL);
  assert.equal(harbor.has(EXIT), true);
  return { ...harbor, size: windows.size };
}

/** The same, for a film that filled the screen before. */
async function playsSmallFromFull(t: TestContext, settings: Partial<Settings> = {}) {
  t.after(() => setWindowFullscreen(false));
  return playsSmall(t, settings, { filledTheScreen: true });
}

test("the next episode plays on in the small window, which can still be left", async (t) => {
  const harbor = await playsSmall(t);
  await harbor.click("Next episode");
  assert.equal(harbor.isLooking(), true);
  assert.equal(harbor.size(), SMALL);
  await harbor.finds();
  await harbor.runs();
  assert.equal(harbor.size(), SMALL);
  await harbor.click(EXIT);
  assert.equal(harbor.size(), OWN);
  assert.equal(harbor.has(EXIT), false);
});

test("a next episode without a source has the whole window for its question", async (t) => {
  const harbor = await playsSmall(t);
  await harbor.click("Next episode");
  await harbor.findsNothing();
  assert.match(harbor.text(), /No sources found/);
  assert.equal(harbor.size(), OWN);
});

test("whoever calls the next episode off sees the sources in the whole window", async (t) => {
  const harbor = await playsSmall(t);
  await harbor.click("Next episode");
  await harbor.click("Cancel");
  assert.equal(harbor.size(), OWN);
});

test("a title opened while a film plays small has the whole window", async (t) => {
  const harbor = await playsSmall(t);
  await harbor.opensTitle();
  assert.equal(harbor.has(EXIT), false);
  assert.equal(harbor.size(), OWN);
});

test("the key for full screen fills the screen from the small window", async (t) => {
  const harbor = await playsSmall(t);
  await harbor.press("f");
  assert.equal(harbor.size(), SCREEN);
  assert.equal(harbor.has(EXIT), false);
  await harbor.press("f");
  assert.equal(harbor.size(), OWN);
});

test("the key for full screen fills the screen again when the film did before", async (t) => {
  const harbor = await playsSmallFromFull(t);
  await harbor.press("f");
  assert.equal(harbor.size(), SCREEN);
  assert.equal(harbor.has(EXIT), false);
});

test("Escape in the small window asks to leave the film, not the screen it filled before", async (t) => {
  const harbor = await playsSmallFromFull(t);
  t.after(closeLeaveConfirm);
  await harbor.press("Escape");
  assert.equal(harbor.size(), SMALL);
  assert.equal(getLeaveConfirm().open, true);
});

for (const fullscreenMode of ["fullscreen", "borderless"] as const)
  for (const keepFullscreenOnExit of [true, false])
    test(`the next episode stays small: ${fullscreenMode}, kept at the end: ${keepFullscreenOnExit}`, async (t) => {
      const harbor = await playsSmallFromFull(t, { fullscreenMode, keepFullscreenOnExit });
      await harbor.click("Next episode");
      assert.equal(harbor.size(), SMALL);
      await harbor.finds();
      await harbor.runs();
      assert.equal(harbor.size(), SMALL);
      await harbor.click(EXIT);
      assert.equal(harbor.size(), SCREEN);
    });

type Harbor = Awaited<ReturnType<typeof playsSmall>>;
const ENDS: Record<string, (harbor: Harbor) => Promise<void>> = {
  "the film is closed": (harbor) => harbor.press("Escape"),
  "a title is opened": (harbor) => harbor.opensTitle(),
  "the next episode has no source": async (harbor) => {
    await harbor.click("Next episode");
    await harbor.findsNothing();
  },
};
for (const [end, comes] of Object.entries(ENDS))
  for (const keepFullscreenOnExit of [true, false])
    test(`when ${end}, Harbor ${keepFullscreenOnExit ? "fills the screen again" : "has its own size again"}`, async (t) => {
      const settings = { keepFullscreenOnExit, playerConfirmLeave: false };
      const harbor = await playsSmallFromFull(t, settings);
      await comes(harbor);
      assert.equal(harbor.has(EXIT), false);
      assert.equal(harbor.size(), keepFullscreenOnExit ? SCREEN : OWN);
    });
