import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import { LATER, cacheParts, flaky } from "./helpers/flaky-service.ts";

const refused = (status: number) => Object.assign(new Error("no"), { status });
const visible = (service: ReturnType<typeof flaky>) =>
  evaluateModule("src/lib/ratings/visible.ts", {
    ...cacheParts,
    "@/lib/social/ratings-api": { fetchUserRatings: service.fetch },
  }).ratingsVisible as (handle: string) => Promise<boolean>;

for (const status of [503, 429]) {
  test(`a ${status} does not read as someone who hides their ratings`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    const service = flaky(refused(status), { items: [] });
    const ask = visible(service);
    assert.equal(await ask("ann"), true);
    assert.equal(await ask("ann"), true);
    assert.equal(service.asked.length, 1, "not again within the minute");
    t.mock.timers.tick(LATER);
    assert.equal(await ask("ann"), false, "the real answer counts once it is there");
  });
}

test("a refusal still counts as hidden", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const service = flaky(refused(403));
  const ask = visible(service);
  assert.equal(await ask("ann"), false);
  t.mock.timers.tick(LATER);
  assert.equal(await ask("ann"), false);
  assert.equal(service.asked.length, 1);
});
