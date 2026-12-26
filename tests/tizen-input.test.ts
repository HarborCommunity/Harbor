import assert from "node:assert/strict";
import test from "node:test";
import { registerTizenKeys } from "../src/lib/tizen-input.ts";
import { isTvBuild, isTvDevice, isWebOsTv } from "../src/lib/platform.ts";

test("Tizen starts as a TV without selecting LG services", (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    value: { documentElement: { dataset: { harborTizen: "" } } },
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  });
  assert.equal(isTvBuild(), true);
  assert.equal(isTvDevice(), true);
  assert.equal(isWebOsTv(), false);
});

test("Samsung Return is mandatory and optional playback keys use the panel's codes", () => {
  const registered: string[] = [];
  const map = registerTizenKeys({
    getSupportedKeys: () => [
      { name: "MediaPlayPause", code: 10252 },
      { name: "MediaPlay", code: 900 },
      { name: "VolumeUp", code: 447 },
    ],
    registerKey: (name) => registered.push(name),
  });
  assert.deepEqual(registered, ["MediaPlayPause", "MediaPlay"]);
  assert.equal(map[10009], "Escape");
  assert.equal(map[10252], "MediaPlayPause");
  assert.equal(map[900], "MediaPlay");
  assert.equal(map[447], undefined);
});

test("a panel declining a media key still handles Back and the remaining keys", () => {
  const map = registerTizenKeys({
    getSupportedKeys: () => [
      { name: "MediaStop", code: 413 },
      { name: "MediaPause", code: 19 },
    ],
    registerKey(name) {
      if (name === "MediaStop") throw new Error("Unsupported");
    },
  });
  assert.equal(map[19], "MediaPause");
  assert.equal(map[413], undefined);
  assert.equal(registerTizenKeys(undefined)[10009], "Escape");
});
