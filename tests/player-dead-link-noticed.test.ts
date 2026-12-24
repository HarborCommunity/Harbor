import assert from "node:assert/strict";
import test from "node:test";
import { mpvBridgeHarness } from "./helpers/mpv-bridge-harness.ts";

const gone = { event: "end-file", reason: "error" };

/** mpv is there from the first load; the second load meets it as it is. */
async function second(url: string, stopFails = false) {
  const h = mpvBridgeHarness();
  await h.bridge.load({ url: "first.mkv" });
  h.emitEvent({ event: "start-file" });
  h.emitEvent({ event: "file-loaded" });
  if (stopFails)
    h.invokeWith(async (command, args) => {
      if (command === "mpv_command" && (args.cmd as string[])[0] === "stop")
        throw new Error("mpv not started");
    });
  return { ...h, loading: h.bridge.load({ url }) };
}

test("a dead link is told at once when mpv takes it in place of the last one", async () => {
  const h = await second("dead.mkv");
  await h.loading;
  h.emitEvent({ event: "end-file", reason: "stop" });
  h.emitEvent({ event: "start-file" });
  assert.equal(h.snapshot().status, "loading");
  h.emitEvent(gone);
  assert.equal(h.snapshot().status, "error");
});

test("a dead link is told at once when mpv had to be started again for it", async () => {
  const h = await second("dead.mkv", true);
  await h.loading;
  // mpv_start answers after the file was handed over, so its events can be first.
  h.emitEvent(gone);
  assert.equal(h.snapshot().status, "error");
});

for (const reason of ["eof", "error"])
  test(`the last file's own end (${reason}) is not taken for the end of the new one`, async () => {
    const h = await second("next.mkv");
    h.emitEvent({ event: "end-file", reason });
    await h.loading;
    h.emitEvent({ event: "end-file", reason });
    assert.equal(h.snapshot().status, "loading");
    h.emitEvent({ event: "start-file" });
    h.emitEvent({ event: "file-loaded" });
    assert.equal(h.snapshot().status, "playing");
  });
