import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, quietImports } from "./helpers/module-dom.ts";
import { FAILURES, LATER, cacheParts, flaky, json } from "./helpers/flaky-service.ts";

for (const [name, failure] of FAILURES) {
  test(`the details of an add-on come back a minute after ${name}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    const service = flaky(failure, json({ meta: { id: "tt1", name: "Show" } }));
    const addon = { transportUrl: "https://a.example", manifest: { id: "a", name: "A" } };
    const { preferredMeta } = evaluateModule(
      "src/lib/meta-resource.ts",
      quietImports({
        "./cache": cacheParts["@/lib/cache"],
        "./recent-failures": cacheParts["@/lib/recent-failures"],
        "./safe-fetch": { safeFetch: service.fetch },
        "./metadata-policy": { addonOnlyMetadata: () => true },
        "./addons": { gatherCatalogAddons: async () => [addon], addonAccepts: () => true },
        "./metadata-addons": {
          orderedMetadataAddons: (addons: unknown) => addons,
          readMetadataAddonOrder: () => [],
          hasNeededMetadata: () => true,
        },
      }),
    );
    assert.equal(await preferredMeta("series", "tt1"), null);
    assert.equal(await preferredMeta("series", "tt1"), null);
    assert.equal(service.asked.length, 1, "not again within the minute");
    t.mock.timers.tick(LATER);
    assert.equal((await preferredMeta("series", "tt1"))?.name, "Show");
    t.mock.timers.tick(LATER);
    await preferredMeta("series", "tt1");
    assert.equal(service.asked.length, 2, "a real answer is kept");
  });
}
