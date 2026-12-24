import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";
import { LATER, cacheParts, flaky, turns } from "./helpers/flaky-service.ts";

const none = async () => null;
const backdrop = (cover: ReturnType<typeof flaky>, over: Record<string, unknown> = {}) =>
  evaluateModule("src/lib/anime-backdrop.ts", {
    ...cacheParts,
    "@/lib/anilist/browse": { anilistArtById: none, anilistArtByMalId: async () => ({}) },
    "@/lib/anilist/relations": { anilistFranchise: async () => [] },
    "@/lib/providers/anime-kitsu-addon": { animeKitsuMeta: none },
    "@/lib/providers/anime-format": {
      animeArtworkKind: () => "tv",
      isDerivedAnimeFormat: () => true,
    },
    "@/lib/providers/anime-mapping": { kitsuToAnilist: none },
    "@/lib/providers/anime-entry": { resolveExternalKitsuId: none },
    "@/lib/providers/jikan": { stripFranchiseSuffix: (x: string) => x },
    "@/lib/providers/kitsu": {
      kitsuCoverImage: () => cover.fetch("cover"),
      parseKitsuId: (id: string) => Number(id.split(":")[1]),
    },
    "@/lib/providers/anime-hero-art-static": { staticHeroArt: none },
    "@/lib/providers/tmdb": { tmdbAnimeLogo: none },
    "@/lib/providers/tvdb-proxy": { fetchTvdbArtwork: none },
    ...over,
  }).resolveHeroBackdrop as (key: string, meta: unknown) => Promise<string | undefined>;

test("the wide picture of an anime comes back when only its poster was there", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const cover = flaky(null, "wide.jpg");
  const load = backdrop(cover);
  const anime = { id: "kitsu:1", name: "Frieren", poster: "poster.jpg" };
  assert.equal(await load("", anime), "poster.jpg");
  assert.equal(await load("", anime), "poster.jpg");
  assert.equal(cover.asked.length, 1, "once a minute for an anime");
  t.mock.timers.tick(LATER);
  assert.equal(await load("", anime), "wide.jpg");
  t.mock.timers.tick(LATER);
  await load("", anime);
  assert.equal(cover.asked.length, 2, "a found picture stays");
});

test("an anime whose picture broke off with an error can be asked for again", async () => {
  const art = flaky(new Error("offline"), { banner: "wide.jpg" });
  const load = backdrop(flaky(null), {
    "@/lib/anilist/browse": { anilistArtByMalId: () => art.fetch("mal"), anilistArtById: none },
    "@/lib/providers/kitsu": { kitsuCoverImage: none, parseKitsuId: () => null },
  });
  const anime = { id: "mal:1", name: "Frieren", poster: "poster.jpg" };
  await assert.rejects(load("", anime));
  assert.equal(await load("", anime), "wide.jpg");
});

function heroLogos(logo: ReturnType<typeof flaky>) {
  const { useHeroLogos } = evaluateModule(
    "src/components/anime-hero/use-hero-logos.ts",
    quietImports({
      ...cacheParts,
      "@/lib/logo": { resolveLogo: () => logo.fetch("logo") },
      "@/lib/providers/anime-hero-art-static": { staticHeroArt: none },
      "@/lib/providers/tmdb/tmdb-image-lang": { imageLangParam: () => "en" },
    }),
  );
  const slides = [{ id: "kitsu:1", type: "series", name: "Frieren" }];
  return ({ tmdbKey = "key" }) => <p>{useHeroLogos(slides, { tmdbKey })["kitsu:1"] ?? "-"}</p>;
}

test("a logo that could not be fetched is asked for again when the page is opened later", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const logo = flaky(undefined, "logo.png");
  const Page = heroLogos(logo);
  await withDomPage(async ({ document, window, render, act }) => {
    Object.assign(globalThis, { localStorage: window.localStorage });
    const open = async (key: string) => {
      await render(<Page key={key} />);
      await act(turns);
      return document.querySelector("p")!.textContent;
    };
    assert.equal(await open("first"), "-");
    assert.equal(await open("soon after"), "-");
    assert.equal(logo.asked.length, 1, "once a minute for a title");
    assert.doesNotMatch(JSON.stringify({ ...window.localStorage }), /null/, "no none is saved");
    t.mock.timers.tick(LATER);
    assert.equal(await open("later"), "logo.png");
    assert.equal(await open("later still"), "logo.png");
    assert.equal(logo.asked.length, 2);
  });
});

test("a logo looked for without a key is looked for again as soon as there is one", async () => {
  const logo = flaky(undefined, "logo.png");
  const Page = heroLogos(logo);
  await withDomPage(async ({ document, window, render, act }) => {
    Object.assign(globalThis, { localStorage: window.localStorage });
    await render(<Page tmdbKey="" />);
    await act(turns);
    await render(<Page tmdbKey="key" />);
    await act(turns);
    assert.equal(document.querySelector("p")!.textContent, "logo.png");
  });
});
