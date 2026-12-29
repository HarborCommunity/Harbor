// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { createElement } from "react";
import "./_localstorage-stub.ts";
import { get, setTmdbLanguage } from "@/lib/providers/tmdb/tmdb-client";
import { fetchMovieAssets, fetchPosterChoices } from "@/lib/providers/tmdb/tmdb-images";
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
