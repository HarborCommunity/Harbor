import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { settle } from "./helpers/window-keys.tsx";

const { readHiddenRun } = await import("@/lib/auto-download/hidden-run");

test("Big Picture and Home wait until somebody opens a Harbor that was started unseen", async (t) => {
  let show = () => {};
  Object.assign(window, {
    __TAURI_OS_PLUGIN_INTERNALS__: { platform: "windows" },
    __TAURI_INTERNALS__: {
      transformCallback: (receive: (event: object) => void) => ((show = () => receive({})), 1),
      invoke: async (command: string) =>
        command === "auto_download_watch_status" ? { background: true } : 1,
    },
  });
  await readHiddenRun();
  const opened = show;
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");

  await wholeHarbor(t, {}, { bigPictureAutoStart: true });
  const bigPicture = () => document.querySelector("[data-bp-root]") !== null;
  assert.equal(bigPicture(), false);
  await act(async () => opened());
  await settle();
  assert.equal(bigPicture(), true);
});
