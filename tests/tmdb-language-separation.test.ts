// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { createElement } from "react";
import "./_localstorage-stub.ts";
import { mediaCacheStats } from "@/lib/media-cache";
import { get, setTmdbLanguage } from "@/lib/providers/tmdb/tmdb-client";
import { imageLangRanker } from "@/lib/providers/tmdb/tmdb-image-lang";
import {
  cachedPosterChoices,
  fetchMovieAssets,
  fetchPosterChoices,
  fetchPosterOriginalLanguage,
} from "@/lib/providers/tmdb/tmdb-images";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const detailsSource = readFileSync(
  new URL("../src/lib/providers/tmdb/tmdb-details.ts", import.meta.url),
  "utf8",
);

test("choosing a TV poster leaves metadata and automatic artwork languages independent", async (t) => {
  const requests: URL[] = [];
  const posters = Array.from({ length: 30 }, (_, i) => ({
    file_path: `/poster-${i}.jpg`,
    iso_639_1: i === 0 ? null : "es",
  }));
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      "https://example.org",
    );
    requests.push(url);
    const filtered =
      url.searchParams.has("language") || url.searchParams.has("include_image_language");
    return Response.json({ posters: filtered ? posters.slice(0, 1) : posters });
  });
  t.after(() => setTmdbLanguage(""));
  await get("fixture", "tv/1");
  setTmdbLanguage("de-DE");
  const [first, second] = await Promise.all([
    fetchPosterChoices("fixture", "tmdb:tv:1"),
    fetchPosterChoices("fixture", "tmdb:tv:1"),
  ]);
  assert.deepEqual(first, posters);
  assert.deepEqual(second, posters);
  const automatic = await fetchMovieAssets("fixture", "tmdb:tv:1", "ja");
  assert.deepEqual(automatic?.posters, [posters[0]]);
  await get("fixture", "tv/2");
  await get("fixture", "tv/3", { language: "fr-FR" });

  assert.equal(requests.length, 5);
  const [unset, picker, artwork, metadata, override] = requests;
  assert.equal(unset.searchParams.has("language"), false);
  assert.ok(picker.pathname.endsWith("/tv/1/images"));
  assert.equal(picker.searchParams.has("language"), false);
  assert.equal(picker.searchParams.has("include_image_language"), false);
  assert.equal(artwork.searchParams.get("include_image_language"), "en,ja,null");
  assert.equal(artwork.searchParams.get("language"), "de-DE");
  assert.equal(metadata.searchParams.get("language"), "de-DE");
  assert.equal(override.searchParams.get("language"), "fr-FR");
});

test("the picker can show cached artwork immediately even when a card lacks its original language", async (t) => {
  const posters = [{ file_path: "/art.jpg", iso_639_1: "ja", width: 500, height: 750 }];
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ posters }));
  await fetchMovieAssets("fixture", "tmdb:movie:41", "ja");
  assert.deepEqual(cachedPosterChoices("tmdb:movie:41", "ja"), posters);
  assert.deepEqual(cachedPosterChoices("tmdb:movie:41"), posters);
  assert.deepEqual(cachedPosterChoices("tmdb:tv:41"), []);
  assert.deepEqual(cachedPosterChoices("tmdb:movie:4"), []);
  assert.equal(fetch.mock.callCount(), 1);
});

test("reopening and retrying a failed picker can recover immediately and keep successful results", async (t) => {
  const posters = [{ file_path: "/recovered.jpg", iso_639_1: "pt" }];
  let offline = true;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    offline ? Response.error() : Response.json({ posters }),
  );
  for (const [id, retry] of [
    ["tmdb:movie:42", false],
    ["tmdb:tv:43", true],
  ] as const) {
    offline = true;
    assert.equal(await fetchPosterChoices("fixture", id), null);
    offline = false;
    assert.deepEqual(await fetchPosterChoices("fixture", id, retry), posters);
    assert.deepEqual(await fetchPosterChoices("fixture", id), posters);
  }
  assert.equal(fetch.mock.callCount(), 4);
});

test("the picker cache only retains posters and leaves the complete images response independent", async (t) => {
  const posters = [
    {
      file_path: "/pt.jpg",
      iso_639_1: "pt",
      vote_count: 150,
      vote_average: 7,
      width: 450,
      height: 675,
    },
  ];
  const images = {
    posters: posters.map((poster) => ({ ...poster, unused: "x".repeat(8000) })),
    backdrops: [{ file_path: "a".repeat(8000) }],
    logos: [{ file_path: "b".repeat(8000) }],
  };
  t.mock.method(globalThis, "fetch", async () => Response.json(images));
  const before = (await mediaCacheStats()).memoryBytes;
  assert.deepEqual(await fetchPosterChoices("fixture", "tmdb:movie:44"), posters);
  const bytes = (await mediaCacheStats()).memoryBytes - before;
  assert.ok(bytes > 0 && bytes < 1000, `picker stored ${bytes} bytes`);
  assert.deepEqual(await get("fixture", "movie/44/images"), images);
});

test("an incomplete image response is retryable and an empty poster list is cacheable", async (t) => {
  const answers = [{}, { posters: {} }, { posters: [null, { file_path: 1 }] }, { posters: [] }];
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(answers.shift()));
  const load = () => fetchPosterChoices("fixture", "tmdb:tv:46");
  assert.equal(await load(), null);
  assert.equal(await load(), null);
  assert.equal(await load(), null);
  assert.deepEqual(await load(), []);
  assert.deepEqual(await load(), []);
  assert.equal(fetch.mock.callCount(), 4);
});

test("original language lookup shares TMDB details and recovers after an offline lookup", async (t) => {
  let offline = true;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    offline ? Response.error() : Response.json({ original_language: "ja", title: "Title" }),
  );
  assert.equal(await fetchPosterOriginalLanguage("fixture", "tmdb:movie:45"), undefined);
  offline = false;
  assert.equal(await get("fixture", "movie/45"), null, "automatic lookups still respect backoff");
  assert.equal(await fetchPosterOriginalLanguage("fixture", "tmdb:movie:45"), "ja");
  assert.deepEqual(await get("fixture", "movie/45"), { original_language: "ja", title: "Title" });
  assert.equal(fetch.mock.callCount(), 2);
});

test("regional artwork preferences rank TMDB's base language before the original and other languages", (t) => {
  t.after(() => localStorage.removeItem("harbor.settings"));
  for (const [name, iso] of [
    ["Portuguese (Brazil)", "pt"],
    ["Spanish (Latin America)", "es"],
  ]) {
    localStorage.setItem(
      "harbor.settings",
      JSON.stringify({ tmdbImageLangs: [name, "Original", "English"] }),
    );
    const rank = imageLangRanker("ja");
    assert.ok(rank(iso) > rank("ja"));
    assert.ok(rank("ja") > rank("en"));
    assert.ok(rank("en") > rank("ru"));
    localStorage.setItem(
      "harbor.settings",
      JSON.stringify({ tmdbImageLangs: [name, "English", "Original"] }),
    );
    const sameOriginal = imageLangRanker(iso);
    assert.ok(sameOriginal(iso) > sameOriginal("en"));
  }
});

test("TMDB details request artwork in the preferred languages", () => {
  assert.match(detailsSource, /include_image_language: imageLangParam\(\)/);
});

test("IMDb-based catalogs resolve through TMDB before selecting localized posters", async () => {
  // TMDB lists this IMDb id both as a film and as a series.
  const ids: Record<string, string> = { movie: "tmdb:movie:1", series: "tmdb:tv:2" };
  const { useLocalizedPoster } = evaluateModule(
    "src/components/poster.tsx",
    quietImports({
      "@/lib/settings": { useSettings: () => ({ settings: { tmdbKey: "key" } }) },
      "@/lib/providers/tmdb/tmdb-image-lang": { shouldLocalizePosters: () => true },
      "@/lib/providers/tmdb/tmdb-imdb-resolve": {
        tmdbIdFromImdb: async (_key: string, imdbId: string, type: string) =>
          imdbId === "tt1" ? ids[type] : null,
      },
      "@/lib/providers/tmdb/tmdb-images": {
        tmdbLocalizedPoster: async (_key: string, id: string) => `poster of ${id}`,
      },
    }),
  );
  const Poster = ({ id, type }: { id: string; type: "movie" | "series" }) =>
    useLocalizedPoster(id, type).url ?? "none";
  await withDomPage(async ({ document, render }) => {
    for (const [id, type, shown] of [
      ["tt1", "series", "poster of tmdb:tv:2"],
      ["tt1", "movie", "poster of tmdb:movie:1"],
      ["tmdb:tv:3", "series", "poster of tmdb:tv:3"],
      ["kitsu:4", "series", "none"],
    ] as const) {
      await render(createElement(Poster, { id, type }));
      assert.equal(document.body.textContent, shown, `${id} as ${type}`);
    }
  });
});
