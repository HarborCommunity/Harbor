import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";

type NativeArgs = { timeoutMs: number; callerWaitsMs?: number };

const calls: NativeArgs[] = [];
const commands: string[] = [];
let answer: () => Promise<unknown> = async () => ({ status: 200, ok: true, body: "", headers: {} });
Object.assign(globalThis, {
  window: Object.assign(globalThis.window ?? {}, {
    __TAURI_INTERNALS__: {
      invoke: (command: string, payload: { args: NativeArgs }) => {
        commands.push(command);
        if (command === "harbor_fetch") calls.push(payload.args);
        return answer();
      },
    },
  }),
});
const {
  allowDirectHost,
  safeFetch,
  safeFetchBase64,
  safeFetchBytes,
  safeFetchLocal,
  safeFetchWithTimeout,
} = await import("../src/lib/safe-fetch.ts");

const URL = "https://api.example.com/list";
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

test("the native side is told how long the app waits for each request", async () => {
  await safeFetch(URL);
  await safeFetchWithTimeout(URL, undefined, 8_000);
  await safeFetchBase64(URL, undefined, 10_000);
  await safeFetchBytes(URL, undefined, 20_000, 1_000);
  await safeFetchBytes(URL, undefined, 20_000, 1_000, false, true);
  assert.deepEqual(
    calls.map((call) => [call.timeoutMs, call.callerWaitsMs]),
    [
      [30_000, 35_000],
      [8_000, 13_000],
      [10_000, 15_000],
      [20_000, 25_000],
      [20_000, 130_000],
    ],
  );
});

test("a request the app gave up on is not sent a second time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  for (const [failsAfter, sent] of [
    [36_000, ["harbor_fetch"]],
    [1_000, ["harbor_fetch", "plugin:http|fetch"]],
  ] as const) {
    commands.length = 0;
    let fail: (error: Error) => void = () => {};
    answer = () => new Promise((_, reject) => (fail = reject));
    const request = safeFetch(URL).catch(() => {});
    await settle();
    t.mock.timers.tick(failsAfter);
    fail(new Error("send: offline"));
    await settle();
    assert.deepEqual(commands, [...sent]);
    t.mock.timers.tick(60_000);
    await request;
  }
});

test("a request that failed in the webview waits only for what is left", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  answer = async () => ({ status: 200, ok: true, body: "", headers: {} });
  allowDirectHost("https://direct.example.com/");
  t.mock.method(globalThis, "fetch", async () => {
    t.mock.timers.tick(10_000);
    throw new TypeError("Failed to fetch");
  });
  calls.length = 0;
  await safeFetch("https://direct.example.com/list");
  assert.deepEqual(
    calls.map((call) => [call.timeoutMs, call.callerWaitsMs]),
    [[25_000, 25_000]],
  );
});

test("a request that never got its turn reads as one that took too long", async () => {
  commands.length = 0;
  answer = () => Promise.reject("fetch queue timeout after 30000 ms");
  await assert.rejects(safeFetch(URL), { name: "TimeoutError" });
  assert.deepEqual(commands, ["harbor_fetch"]);
});

test("an answer that never comes ends when the app said it would", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  answer = () => new Promise(() => {});
  let ended = 0;
  for (const request of [safeFetchBase64, safeFetchLocal])
    void request(URL, undefined, 10_000).catch(() => (ended += 1));
  await settle();
  for (const [ms, count] of [
    [14_000, 0],
    [1_500, 2],
  ]) {
    t.mock.timers.tick(ms);
    await settle();
    assert.equal(ended, count);
  }
});
