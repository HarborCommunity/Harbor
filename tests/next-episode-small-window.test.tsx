import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { desktopWindows } from "./helpers/desktop-windows.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

const OWN = "1600x1000";
const SMALL = "480x320";
const EXIT = "Exit Picture in Picture";

/** The first episode, playing in the small window. */
async function playsSmall(t: TestContext) {
  const windows = desktopWindows(OWN, SMALL);
  const harbor = await wholeHarbor(t, {
    ...windows.does,
    mpv_probe: () => ({ available: true }),
  });
  await harbor.wants(1);
  await harbor.finds();
  await harbor.runs();
  await harbor.press("u");
  assert.equal(windows.size(), SMALL);
  assert.equal(harbor.has(EXIT), true);
  return { ...harbor, size: windows.size };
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
