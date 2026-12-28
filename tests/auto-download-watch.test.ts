import assert from "node:assert/strict";
import test from "node:test";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

function watch(
  name: string,
  options: { os?: string; fail?: boolean; items?: any[]; background?: boolean } = {},
) {
  const calls: [string, unknown][] = [];
  const state = { items: options.items ?? [], fail: options.fail ?? false };
  let changed = () => {};
  let shown = () => {};
  const is = (os: string) => () => (options.os ?? "windows") === os;
  const harness = hookHarness("src/lib/auto-download/watch.ts", name, {
    "@tauri-apps/api/core": {
      invoke: async (command: string, args: unknown) => {
        calls.push([command, args]);
        if (state.fail) throw new Error("fixture");
        return { supported: true, enabled: true, background: !!options.background };
      },
    },
    "@tauri-apps/api/event": {
      listen: async (_event: string, fn: () => void) => ((shown = fn), () => (shown = () => {})),
    },
    "@/lib/boot-splash/shown": { SHOWN_EVENT: "shown" },
    "@/lib/download/downloads-store": {
      downloadsSnapshot: () => state.items,
      subscribeDownloads: (fn: () => void) => ((changed = fn), () => (changed = () => {})),
    },
    "@/lib/platform": {
      isWindowsDesktop: is("windows"),
      isMacDesktop: is("macos"),
      isLinuxDesktop: is("linux"),
    },
  });
  return { call: harness.render, calls, state, change: () => changed(), show: () => shown() };
}

test("the next time is sent once, and again after a failed save", async () => {
  const run = watch("publishWatchDue", { fail: true });
  await run.call(5);
  run.state.fail = false;
  await run.call(5);
  await run.call(5);
  await run.call(null);
  assert.deepEqual(
    run.calls.map(([, args]) => (args as { dueMs: number | null }).dueMs),
    [5, 5, null],
  );
});

test("a phone or TV never asks for the watcher", async () => {
  const due = watch("publishWatchDue", { os: "android" });
  await due.call(5);
  const status = watch("watchStatus", { os: "android" });
  assert.deepEqual(await status.call(), { supported: false, enabled: false, background: false });
  assert.equal(due.calls.length + status.calls.length, 0);
});

test("the wait ends with the last running download", async () => {
  const run = watch("downloadsSettled", { items: [{ status: "downloading" }] });
  let settled = false;
  void run.call().then(() => (settled = true));
  await flushPromises();
  assert.equal(settled, false);
  run.state.items = [{ status: "error" }, { status: "done" }, { status: "paused" }];
  run.change();
  await flushPromises();
  assert.equal(settled, true);
});

test("a run counts as hidden until the window is shown", async () => {
  const hidden = watch("useHiddenRun", { background: true });
  assert.equal(hidden.call(), true);
  await flushPromises();
  assert.equal(hidden.call(), true);
  hidden.show();
  assert.equal(hidden.call(), false);
});

test("a Harbor that was opened normally, or a phone, is not a hidden run", async () => {
  const opened = watch("useHiddenRun");
  opened.call();
  await flushPromises();
  assert.equal(opened.call(), false);
  const failed = watch("useHiddenRun", { fail: true });
  failed.call();
  await flushPromises();
  assert.equal(failed.call(), false);
  const phone = watch("useHiddenRun", { os: "android" });
  assert.equal(phone.call(), false);
  assert.equal(phone.calls.length, 0);
});
