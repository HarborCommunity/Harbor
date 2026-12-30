// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const source = read("src/lib/skip-intro/index.ts");
const identity = read("src/lib/streams/anime-identity.ts");

test("the eligibility gate already accepts tt and tmdb series", () => {
  // AIOMetadata and Cinemeta both hand out tt ids for series, which left AniSkip unused.
  assert.match(identity, /metaId\.startsWith\("tt"\) \|\| metaId\.startsWith\("tmdb:tv:"\)/);
  assert.match(
    identity,
    /if \(episode\.kitsuStreamId != null\) return false;/,
    "an id that already names its entry needs no mapping",
  );
});

test("AniSkip is no longer keyed off the raw kitsu id alone", () => {
  assert.match(source, /setMapped\(identity\.streamId\)/, "AniSkip counts within the entry");
  assert.match(source, /aniSkipEntry = isOwnEnough \? ownEntry : mapped/);
  assert.match(source, /fetchAnimeAniSkipSegments\(aniSkipEntry, /);
});

test("prefetch warms the same mapping the player will use", () => {
  const prefetch = source.slice(source.indexOf("export function prefetchSegments"));
  assert.match(prefetch, /animeIdentityEligible\(meta\.id, episode\)/);
  assert.match(prefetch, /warm\(identity\.streamId\)/, "with the number in the entry");
});
