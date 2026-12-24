import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import { LATER, flaky } from "./helpers/flaky-service.ts";

const film = { id: "tt1", type: "movie", name: "Film" };
const show = { id: "tt2", type: "series", name: "Film Show" };

test("a title search that found nothing, or only half, is made again a minute later", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const search = flaky(
    { movies: [], series: [] },
    { movies: [], series: [show] },
    { movies: [film], series: [show] },
  );
  const { searchTitleCandidates } = evaluateModule("src/lib/subtitles/title-search.ts", {
    "@/lib/search": { searchCinemeta: search.fetch },
    "@/lib/providers/jikan": { stripFranchiseSuffix: (title: string) => title },
  });
  const found = async () => (await searchTitleCandidates("Film")).length;
  assert.equal(await found(), 0);
  assert.equal(await found(), 0);
  assert.equal(search.asked.length, 1, "not again within the minute");
  t.mock.timers.tick(LATER);
  assert.equal(await found(), 1);
  t.mock.timers.tick(LATER);
  assert.equal(await found(), 2);
  t.mock.timers.tick(LATER);
  assert.equal(await found(), 2);
  assert.equal(search.asked.length, 3, "a whole answer is kept");
});
