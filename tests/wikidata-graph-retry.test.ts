import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import { LATER, browser, cacheParts, down, flaky, json } from "./helpers/flaky-service.ts";

const KEY = "harbor.graph.wikidata.v3";
const film = {
  other: { value: "http://www.wikidata.org/entity/Q1" },
  otherLabel: { value: "Spione" },
  tmdb: { value: "12" },
  shared: { value: "4" },
  who: { value: "Fritz Lang | Thea von Harbou" },
};
const rows = (...bindings: unknown[]) => json({ results: { bindings } });
const isCrew = (url: string) => decodeURIComponent(url).includes("?shared");

const graph = (service: ReturnType<typeof flaky>) =>
  evaluateModule("src/lib/providers/wikidata-graph.ts", {
    ...cacheParts,
    "../cache": cacheParts["@/lib/cache"],
    "@/lib/safe-fetch": { safeFetch: service.fetch },
  }).fetchGraph as (id: string) => Promise<{ crew: unknown[] }>;

test("what the crew also made comes back when only that question failed", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const page = browser(t);
  let up = false;
  const service = flaky((url: string) => (!isCrew(url) ? rows() : up ? rows(film) : down()));
  const load = graph(service);
  assert.equal((await load("tt1")).crew.length, 0);
  await load("tt1");
  assert.equal(service.asked.length, 3, "the three questions are asked once a minute");
  page.runTimers();
  up = true;
  assert.equal(page.disk(KEY)?.tt1, undefined, "half an answer is not saved for a month");
  t.mock.timers.tick(LATER);
  assert.equal((await load("tt1")).crew.length, 1);
  page.runTimers();
  assert.equal(page.disk(KEY).tt1.crew.length, 1);
});

test("a dead Wikidata is asked once a minute for a title", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  browser(t);
  const service = flaky(down());
  const load = graph(service);
  await load("tt1");
  await load("tt1");
  assert.equal(service.asked.length, 3);
});
