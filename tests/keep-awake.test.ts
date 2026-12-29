import assert from "node:assert/strict";
import test from "node:test";
import { loadSource } from "./helpers/load-source.ts";

test("a finished download does not let the computer sleep during a film", () => {
  const sent: boolean[] = [];
  const { keepAwake } = loadSource("src/lib/keep-awake.ts", {
    "@tauri-apps/api/core": {
      invoke: async (_command: string, args: { on: boolean }) => void sent.push(args.on),
    },
  });
  const download = keepAwake();
  const film = keepAwake();
  download();
  download();
  assert.deepEqual(sent, [true]);
  film();
  assert.deepEqual(sent, [true, false]);
});
