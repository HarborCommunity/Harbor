import { renderElement } from "./helpers/picker-dom.tsx";
import { desktopWindows } from "./helpers/desktop-windows.ts";
import { turns } from "./helpers/flaky-service.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, useEffect, useState } from "react";

const { useSettings } = await import("../src/lib/settings.tsx");
const { useWholeWindow } = await import("../src/lib/player/use-whole-window.ts");
const { usePipMode } = await import("../src/views/player/hooks/use-pip-mode.ts");

const OWN = "1600x1000";
const SMALL = "480x320";

/** A film in Harbor on a desktop; without one, Harbor shows a page. */
async function film(t: TestContext, pipBehavior: "resize" | "native" = "resize") {
  const windows = desktopWindows(OWN, SMALL);
  let player!: ReturnType<typeof usePipMode>;
  let setPlays!: (plays: boolean) => void;
  const Film = () => {
    player = usePipMode({ bridgeRef: { current: null }, setChromeHidden() {} });
    return null;
  };
  const Harbor = () => {
    const { update } = useSettings();
    const [plays, set] = useState(false);
    setPlays = set;
    useEffect(() => update({ pipBehavior }), [update]);
    useWholeWindow(!plays);
    return plays ? <Film /> : null;
  };
  const page = await renderElement(<Harbor />);
  t.after(async () => {
    await page.unmount();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });
  const step = async (run: () => unknown) => {
    await act(async () => void run());
    await act(turns);
  };
  // Only now: the settings around the film want more of a desktop than its windows.
  mockIPC((command) => windows.does[command]?.() ?? null, { shouldMockEvents: true });
  await step(() => setPlays(true));
  return {
    size: windows.size,
    floats: windows.floats,
    isSmall: () => player.pipMode,
    press: () => step(() => player.togglePipMode()),
    leaves: () => step(() => setPlays(false)),
    pressesAndLeaves: () =>
      step(() => {
        void player.togglePipMode();
        setPlays(false);
      }),
    /** The way of the close button: use-player-exit.ts gives the window back, then takes the film away. */
    closes: async () => {
      await step(() => player.exitPip());
      await step(() => setPlays(false));
    },
    /** The button in the film's own window (video-pip.tsx). */
    comesHome: () => step(windows.does.pip_window_exit),
    hearsNothing: windows.hearsNothing,
    hearsAgain: () => step(windows.hearsAgain),
  };
}

test("a film closed while it plays small gives the window back once", async (t) => {
  const harbor = await film(t);
  await harbor.press();
  assert.equal(harbor.size(), SMALL);
  await harbor.closes();
  assert.equal(harbor.size(), OWN);
});

test("a film that never played small leaves the window alone", async (t) => {
  const harbor = await film(t);
  await harbor.leaves();
  assert.equal(harbor.size(), OWN);
});

test("a film left while the window still shrinks gives it back too", async (t) => {
  const harbor = await film(t);
  await harbor.pressesAndLeaves();
  assert.equal(harbor.size(), OWN);
});

test("a second press that comes before the page has heard of the first gives the window back", async (t) => {
  const harbor = await film(t);
  harbor.hearsNothing();
  await harbor.press();
  await harbor.press();
  await harbor.hearsAgain();
  assert.equal(harbor.size(), OWN);
  assert.equal(harbor.isSmall(), false);
});

test("a film that came home from its own window can be sent out again", async (t) => {
  const harbor = await film(t, "native");
  await harbor.press();
  await harbor.comesHome();
  assert.equal(harbor.isSmall(), false);
  await harbor.press();
  assert.equal(harbor.floats(), true);
});

test("a film in a window of its own takes that window along", async (t) => {
  const harbor = await film(t, "native");
  await harbor.press();
  assert.equal(harbor.floats(), true);
  await harbor.leaves();
  assert.equal(harbor.floats(), false);
  assert.equal(harbor.size(), OWN);
});
