import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import { FAILURES, LATER, cacheParts, flaky, json } from "./helpers/flaky-service.ts";

const settled = () => new Promise((done) => setTimeout(done, 5));
const dubs = (service: ReturnType<typeof flaky>, kitsuToMal: () => Promise<number | null>) =>
  evaluateModule("src/lib/providers/anime-dub-sub.ts", {
    ...cacheParts,
    "@/lib/safe-fetch": { safeFetch: service.fetch },
    "@/lib/providers/anime-mapping": { kitsuToMal, kitsuToAnilist: async () => null },
  });

for (const [name, failure] of FAILURES) {
  test(`the dub badges come back after ${name}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    const service = flaky(failure, json([{ idMal: 5 }]));
    const d = dubs(service, async () => null);
    for (let card = 0; card < 40; card++) {
      d.ensureDubSet();
      if (card % 10 === 0) await settled();
    }
    await settled();
    assert.equal(service.asked.length, 1, "forty cards ask a dead feed once a minute");
    assert.equal(d.animeHasDub("mal:5"), false);
    t.mock.timers.tick(LATER);
    d.ensureDubSet();
    await settled();
    assert.equal(d.animeHasDub("mal:5"), true);
  });
}

test("an anime whose id could not be found is looked up again after a minute", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const ids = flaky(null, 5);
  const d = dubs(flaky(json([{ idMal: 5 }])), () => ids.fetch("kitsu"));
  d.ensureDubForAnimeId("kitsu:1");
  await settled();
  d.ensureDubForAnimeId("kitsu:1");
  await settled();
  assert.equal(ids.asked.length, 1);
  t.mock.timers.tick(LATER);
  d.ensureDubForAnimeId("kitsu:1");
  await settled();
  assert.equal(d.animeHasDub("kitsu:1"), true);
});
