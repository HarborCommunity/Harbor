// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { isDirectHostDemoted, resetDirectHostPolicy } from "../src/lib/direct-host-policy.ts";

const SIMKL = "https://api.simkl.com/sync/activities";
const TMDB = "https://api.themoviedb.org/3/movie/1";
const CREDENTIALS = { Authorization: "Bearer token", "simkl-api-key": "key" };
const NATIVE = { status: 200, ok: true, body: "native", contentType: "text/plain", headers: {} };

type Setup = {
  webview: (signal: AbortSignal) => Promise<Response>;
  native?: () => unknown;
};

const settle = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};

async function desktop(t: any, { webview, native = () => NATIVE }: Setup) {
  const globals = globalThis as any;
  const before = { window: globals.window, fetch: globals.fetch };
  t.after(() => Object.assign(globals, before));
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  resetDirectHostPolicy();
  const nativeArgs: Record<string, unknown>[] = [];
  globals.fetch = (_url: string, init: RequestInit) => webview(init.signal!);
  globals.window = {
    __TAURI_INTERNALS__: {
      invoke: async (_command: string, { args }: { args: Record<string, unknown> }) => {
        nativeArgs.push(args);
        return native();
      },
      transformCallback: () => 0,
    },
    location: { hostname: "tauri.localhost", protocol: "http:" },
    addEventListener: () => {},
  };
  const mod = await import(`../src/lib/safe-fetch.ts?direct-body=${Math.random()}`);
  return { ...(mod as typeof import("../src/lib/safe-fetch.ts")), nativeArgs };
}

/** A response whose headers arrive at once, and its body when the test says so. */
function slowBody(signal: AbortSignal) {
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => void (body = controller),
  });
  signal.addEventListener("abort", () => body.error(new DOMException("Aborted", "AbortError")));
  const send = (text: string) => body.enqueue(new TextEncoder().encode(text));
  return { response: new Response(stream), send, body };
}

test("a body that stalls after the headers goes to the native bridge", async (t: any) => {
  const { safeFetch } = await desktop(t, {
    webview: async (signal) => slowBody(signal).response,
  });
  const text = safeFetch(TMDB).then((res) => res.text());
  await settle();
  t.mock.timers.tick(12_000);
  assert.equal(await text, "native");
});

test("a slow body that keeps coming is not cut off", async (t: any) => {
  let sender!: ReturnType<typeof slowBody>;
  const { safeFetch, nativeArgs } = await desktop(t, {
    webview: async (signal) => (sender = slowBody(signal)).response,
  });
  const text = safeFetch(TMDB).then((res) => res.text());
  for (const part of ["a", "b", "c"]) {
    await settle();
    t.mock.timers.tick(9_000);
    sender.send(part);
  }
  await settle();
  sender.body.close();
  assert.equal(await text, "abc");
  assert.equal(nativeArgs.length, 0);
});

test("the caller can cancel while the body is on its way", async (t: any) => {
  let signal!: AbortSignal;
  const { safeFetch } = await desktop(t, {
    webview: async (given) => slowBody((signal = given)).response,
  });
  const caller = new AbortController();
  const request = safeFetch(TMDB, { signal: caller.signal });
  await settle();
  caller.abort();
  await assert.rejects(request, { name: "AbortError" });
  assert.equal(signal.aborted, true, "the download stops as well");
});

test("a status without a body stays without one", async (t: any) => {
  const { safeFetch } = await desktop(t, {
    webview: async () => new Response(null, { status: 204, headers: { "x-fixture": "kept" } }),
  });
  const res = await safeFetch(SIMKL, { method: "DELETE", headers: CREDENTIALS });
  assert.equal(res.status, 204);
  assert.equal(res.body, null);
  assert.equal(res.headers.get("x-fixture"), "kept");
});

test("being offline does not keep a host off its direct way afterwards", async (t: any) => {
  const { safeFetch } = await desktop(t, {
    webview: async () => {
      throw new TypeError("Failed to fetch");
    },
    native: () => {
      throw new Error("send: offline");
    },
  });
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(safeFetch(SIMKL, { headers: CREDENTIALS }), /offline/);
  }
  assert.equal(isDirectHostDemoted("api.simkl.com"), false);
});

test("a dropped Simkl request reads as one, not as a refusal of the account", async (t: any) => {
  const { safeFetch } = await desktop(t, {
    webview: async () => {
      throw new TypeError("Failed to fetch");
    },
    native: () => ({
      ...NATIVE,
      status: 403,
      body: "<title>Attention Required! | Cloudflare</title>",
      headers: { "content-type": "text/html; charset=UTF-8" },
    }),
  });
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(safeFetch(SIMKL, { headers: CREDENTIALS }), /Failed to fetch/);
  }
  assert.equal(isDirectHostDemoted("api.simkl.com"), false);
});

test("the native bridge gets the time that is left of the caller's own limit", async (t: any) => {
  const { safeFetchWithTimeout, nativeArgs } = await desktop(t, {
    webview: async (signal) => slowBody(signal).response,
  });
  const request = safeFetchWithTimeout(TMDB, undefined, 60_000);
  await settle();
  t.mock.timers.tick(12_000);
  await request;
  assert.equal(nativeArgs[0].timeoutMs, 53_000);
});
