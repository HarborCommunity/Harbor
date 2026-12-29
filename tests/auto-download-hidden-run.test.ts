import assert from "node:assert/strict";
import test from "node:test";
import { loadSource } from "./helpers/load-source.ts";

function page(answers: boolean[], canListen = true) {
  let shown = () => {};
  const run = loadSource("src/lib/auto-download/hidden-run.ts", {
    react: {},
    "@tauri-apps/api/event": {
      listen: async (_event: string, fn: () => void) => {
        if (!canListen) throw new Error("fixture");
        shown = fn;
        return () => {};
      },
    },
    "@/lib/boot-splash/shown": { SHOWN_EVENT: "shown" },
    "./watch": { watchStatus: async () => ({ background: answers.shift() ?? false }) },
  });
  return { ...run, show: () => shown() };
}

test("a run counts as hidden until the window is shown", async () => {
  const hidden = page([true, true]);
  assert.equal(hidden.hiddenRun(), false);
  await hidden.readHiddenRun();
  assert.equal(hidden.hiddenRun(), true);
  hidden.show();
  assert.equal(hidden.hiddenRun(), false);
});

test("a Harbor that was opened, also just now, is not a hidden run", async () => {
  for (const run of [page([false]), page([true, false]), page([true, true], false)]) {
    await run.readHiddenRun();
    assert.equal(run.hiddenRun(), false);
  }
});

test("no sound for a message while nobody has opened Harbor", () => {
  let played = 0;
  class Sound {
    play = async () => void (played += 1);
    pause() {}
  }
  Object.assign(globalThis, { window: globalThis, Audio: Sound });
  for (const hidden of [true, false]) {
    const { playDmChime } = loadSource("src/lib/social/dm-chime.ts", {
      "@/lib/auto-download/hidden-run": { hiddenRun: () => hidden },
      "./dm-preferences": {
        currentDmCustomSound: () => ({ dataUrl: "data:audio/wav;base64," }),
        currentDmCustomSoundVolume: () => 50,
      },
    });
    playDmChime();
    assert.equal(played, hidden ? 0 : 1);
  }
});
