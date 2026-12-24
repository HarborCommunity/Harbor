import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

/** The provider with a request function and the "metadata from add-ons only" policy given. */
function provider(request, addonOnly = () => false) {
  const source = readFileSync(
    new URL("../src/lib/providers/harbor-imdb.ts", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", "fetch", code)(
    (name) =>
      name === "@/lib/metadata-policy"
        ? { addonOnlyMetadata: addonOnly }
        : name === "@/lib/maintenance"
          ? { registerEvictable: () => {} }
          : {},
    exports,
    request,
  );
  return exports;
}

test("duplicate cards share an in-flight title rating and cache the result", async () => {
  let requests = 0;
  let finish;
  const response = new Promise((resolve) => {
    finish = resolve;
  });
  const { harborImdbTitle } = provider(() => {
    requests++;
    return response;
  });
  const cards = Array.from({ length: 20 }, () => harborImdbTitle("tt123"));
  assert.equal(requests, 1);
  finish({ ok: true, json: async () => ({ rating: 8.2 }) });
  assert.deepEqual(await Promise.all(cards), Array(20).fill(8.2));
  assert.equal(await harborImdbTitle("tt123"), 8.2);
  assert.equal(requests, 1);
});

test("a cached rating is not handed out while only add-ons may give metadata", async () => {
  let addonOnly = false;
  const { harborImdbTitle, harborImdbTitleCached } = provider(
    async () => ({ ok: true, json: async () => ({ rating: 8.2 }) }),
    () => addonOnly,
  );
  assert.equal(harborImdbTitleCached("tt123"), undefined);
  await harborImdbTitle("tt123");
  assert.equal(harborImdbTitleCached("tt123"), 8.2);
  addonOnly = true;
  assert.equal(harborImdbTitleCached("tt123"), null);
  assert.equal(await harborImdbTitle("tt123"), null);
});
