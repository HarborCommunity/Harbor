import assert from "node:assert/strict";
import test from "node:test";

Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: { getItem: () => null, setItem() {}, removeItem() {} },
});

Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
Object.defineProperty(globalThis, "location", {
  configurable: true,
  value: new URL("http://localhost/"),
});

test("the second page of a genre asks for both in one part, as the catalog server expects", async (t) => {
  const { CINEMETA, topMovies, topSeries } = await import("../src/lib/cinemeta.ts");
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(String(url).slice(`${CINEMETA}/catalog/`.length));
    return new Response('{"metas":[]}');
  });
  await topMovies();
  await topMovies("Sci-Fi");
  await topMovies("Drama", 50);
  await topSeries(undefined, 50);
  assert.deepEqual(asked, [
    "movie/top.json",
    "movie/top/genre=Sci-Fi.json",
    "movie/top/genre=Drama&skip=50.json",
    "series/top/skip=50.json",
  ]);
});
