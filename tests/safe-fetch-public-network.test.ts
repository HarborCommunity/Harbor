import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { SUBTITLE_PUBLIC_NETWORK_HEADER } from "../src/lib/subtitles/provider-url.ts";

type NativeArgs = { publicNetworkOnly: boolean; headers: Record<string, string> };

const calls: NativeArgs[] = [];
Object.assign(globalThis, {
  window: Object.assign(globalThis.window ?? {}, {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, payload: { args: NativeArgs }) => {
        assert.equal(command, "harbor_fetch");
        calls.push(payload.args);
        return { status: 200, ok: true, body: "", headers: {} };
      },
    },
  }),
});
const { safeFetchBase64, safeFetchBytes } = await import("../src/lib/safe-fetch.ts");

test("a download limited to public addresses stays limited in the native request", async () => {
  const url = "https://cdn.example.com/subtitle.srt";
  await safeFetchBytes(url, { headers: { [SUBTITLE_PUBLIC_NETWORK_HEADER]: "1", "X-Test": "1" } });
  await safeFetchBytes(url, { headers: { "X-Test": "1" } });
  assert.deepEqual(
    calls.map((call) => call.publicNetworkOnly),
    [true, false],
  );
  for (const call of calls) assert.deepEqual(call.headers, { "x-test": "1" });
});

test("the limit holds however its header is written", async () => {
  const written: HeadersInit[] = [
    { [SUBTITLE_PUBLIC_NETWORK_HEADER]: "true" },
    [
      [SUBTITLE_PUBLIC_NETWORK_HEADER, "1"],
      [SUBTITLE_PUBLIC_NETWORK_HEADER, "0"],
    ],
  ];
  for (const headers of written) {
    calls.length = 0;
    await safeFetchBytes("https://cdn.example.com/subtitle.srt", { headers });
    assert.deepEqual(
      calls.map((call) => [call.publicNetworkOnly, call.headers]),
      [[true, {}]],
    );
    await assert.rejects(
      safeFetchBytes("http://127.0.0.1:8080/subtitle.srt", { headers }),
      /blocked non-public/,
    );
    await assert.rejects(
      safeFetchBase64("http://127.0.0.1:8080/subtitle.srt", { headers })!,
      /blocked non-public/,
    );
  }
});

test("a Request that carries the limit is not sent without it", async () => {
  const request = new Request("http://127.0.0.1:8080/subtitle.srt", {
    headers: { [SUBTITLE_PUBLIC_NETWORK_HEADER]: "1" },
  });
  await assert.rejects(safeFetchBytes(request), /blocked non-public/);
});
