import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";

type Way = "page" | "again" | "native";

/** Which ways to the picture were tried, when only those in `open` are not refused. */
async function ways(open: Way[], app: boolean): Promise<{ tried: Way[]; found: boolean }> {
  const tried: Way[] = [];
  const answer = async (way: Way) => {
    tried.push(way);
    if (!open.includes(way)) throw new TypeError("Failed to fetch");
    return new Response("picture", { headers: { "content-type": "image/png" } });
  };
  const g = globalThis as Record<string, unknown>;
  const before = { fetch: g.fetch, window: g.window };
  g.window = app ? { __TAURI_INTERNALS__: {} } : {};
  g.fetch = (_: string, init?: RequestInit) => answer(init?.cache === "reload" ? "again" : "page");
  try {
    const { logoBytes } = evaluateModule("src/lib/logo-pixels.ts", {
      "@/lib/safe-fetch": { safeFetchBytes: () => answer("native") },
    });
    const found = await logoBytes("https://logos.test/one.png").catch(() => null);
    return { tried, found: !!found };
  } finally {
    Object.assign(g, before);
  }
}

test("a logo is read from the picture the page already has", async () => {
  assert.deepEqual(await ways(["page", "again", "native"], true), { tried: ["page"], found: true });
});

test("one the page may not read is fetched by the app, or once more where there is no app", async () => {
  assert.deepEqual(await ways(["native"], true), { tried: ["page", "native"], found: true });
  assert.deepEqual(await ways(["again"], false), { tried: ["page", "again"], found: true });
  assert.deepEqual(await ways([], false), { tried: ["page", "again"], found: false });
});
