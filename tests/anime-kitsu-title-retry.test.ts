import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateModule, quietImports } from "./helpers/module-dom.ts";
import { FAILURES, LATER, cacheParts, flaky, json } from "./helpers/flaky-service.ts";

const FILE = "src/lib/anime-title.ts";

for (const [name, failure] of FAILURES) {
  test(`the title of an anime in one's language comes back after ${name}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    const titles = { en_jp: "Sousou no Frieren" };
    const service = flaky(failure, json({ data: { attributes: { titles } } }));
    const { kitsuTitles } = evaluateModule(
      FILE,
      quietImports({ ...cacheParts, "@/lib/safe-fetch": { safeFetch: service.fetch } }),
      `${readFileSync(FILE, "utf8")}\nexport { kitsuTitles };`,
    );
    assert.equal(await kitsuTitles(1), null);
    assert.equal(await kitsuTitles(1), null);
    assert.equal(service.asked.length, 1, "once a minute for an anime");
    t.mock.timers.tick(LATER);
    assert.deepEqual(await kitsuTitles(1), titles);
  });
}
