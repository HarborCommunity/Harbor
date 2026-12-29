import assert from "node:assert/strict";
import test from "node:test";
import { loadSource } from "./helpers/load-source.ts";

function awake() {
  const sent: string[] = [];
  const { keepAwake } = loadSource("src/lib/keep-awake.ts", {
    "@tauri-apps/api/core": {
      invoke: async (_command: string, args: { on: boolean; display: boolean }) =>
        void sent.push(args.on ? (args.display ? "display" : "system") : "off"),
    },
  });
  return { keepAwake, sent };
}

test("a download keeps the computer awake, but not its screen", () => {
  const { keepAwake, sent } = awake();
  keepAwake("system")();
  assert.deepEqual(sent, ["system", "off"]);
});

test("a finished download does not let the computer sleep during a film", () => {
  const { keepAwake, sent } = awake();
  const download = keepAwake("system");
  const film = keepAwake();
  download();
  download();
  assert.deepEqual(sent, ["system", "display"]);
  film();
  assert.deepEqual(sent, ["system", "display", "off"]);
});

test("the screen may go off again when the film ends before the download", () => {
  const { keepAwake, sent } = awake();
  const film = keepAwake();
  const download = keepAwake("system");
  film();
  assert.deepEqual(sent, ["display", "system"]);
  download();
  assert.deepEqual(sent, ["display", "system", "off"]);
});
