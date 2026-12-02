import assert from "node:assert/strict";
import test from "node:test";
import { checkAdultAddonInstall } from "../src/lib/addon-store.ts";
import { adultContentHidden, setActiveAdultFilter } from "../src/lib/addons-store/adult-filter.ts";
import { contentCatalogs, fetchCatalogRow, type Addon } from "../src/lib/addons.ts";
import { parseStoredSettings } from "../src/lib/settings/load.ts";
import { fetchAddonStreams } from "../src/lib/streams/addons.ts";

const regular: Addon = {
  manifest: {
    id: "fixture.standard",
    name: "Fixture Standard",
    types: ["movie"],
    resources: ["stream"],
    catalogs: [
      { type: "movie", id: "regular", name: "Movies" },
      { type: "movie", id: "nsfw", name: "Adult content" },
    ],
  },
  transportUrl: "https://standard.example/manifest.json",
};
const adult: Addon = {
  manifest: {
    ...regular.manifest,
    id: "fixture.marked",
    name: "Fixture Marked",
    behaviorHints: { adult: true },
  },
  transportUrl: "https://marked.example/manifest.json",
};

test("old settings use the content filter and default to hiding adult content", () => {
  assert.equal(adultContentHidden(), true);
  assert.equal(parseStoredSettings('{"showAdultAddons":true}').settings.hideContent.adult, true);
  assert.equal(
    parseStoredSettings('{"hideContent":{"adult":false}}').settings.hideContent.adult,
    false,
  );
});

test("the active filter hides known adult addons and catalogs and restores them when disabled", async () => {
  const original = globalThis.fetch;
  const requested: string[] = [];
  globalThis.fetch = async (input) => {
    requested.push(String(input));
    return new Response(
      JSON.stringify({ streams: [{ name: "Fixture", url: "https://media.example/video" }] }),
    );
  };
  const streams = () =>
    fetchAddonStreams(
      [regular, adult],
      { type: "movie", ids: ["tt123"] },
      new AbortController().signal,
    );
  try {
    setActiveAdultFilter(true);
    assert.throws(() => checkAdultAddonInstall(adult.manifest), /Hide adult content/);
    assert.doesNotThrow(() => checkAdultAddonInstall(regular.manifest));
    assert.deepEqual(contentCatalogs(adult), []);
    assert.deepEqual(
      contentCatalogs(regular).map((catalog) => catalog.id),
      ["regular"],
    );
    assert.equal((await streams()).length, 1);
    assert.equal(requested.length, 1);
    assert.ok(requested[0].startsWith("https://standard.example/"));

    setActiveAdultFilter(false);
    assert.doesNotThrow(() => checkAdultAddonInstall(adult.manifest));
    assert.equal(contentCatalogs(adult).length, 2);
    await streams();
    assert.ok(requested.some((url) => url.startsWith("https://marked.example/")));

    requested.length = 0;
    setActiveAdultFilter(true);
    await streams();
    assert.equal(requested.length, 1);
    assert.ok(requested[0].startsWith("https://standard.example/"));
  } finally {
    setActiveAdultFilter(true);
    globalThis.fetch = original;
  }
});

test("switching the filter applies to cached mixed catalog rows", async () => {
  const original = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return new Response(
      JSON.stringify({
        metas: [
          { id: "tt1", name: "Regular", type: "movie" },
          { id: "tt2", name: "Flagged", type: "movie", adult: true },
        ],
      }),
    );
  };
  const ids = async () =>
    (await fetchCatalogRow(regular, regular.manifest.catalogs![0])).value?.metas.map((m) => m.id);
  try {
    setActiveAdultFilter(false);
    assert.deepEqual(await ids(), ["tt1", "tt2"]);
    setActiveAdultFilter(true);
    assert.deepEqual(await ids(), ["tt1"]);
    setActiveAdultFilter(false);
    assert.deepEqual(await ids(), ["tt1", "tt2"]);
    assert.equal(requests, 1);
  } finally {
    setActiveAdultFilter(true);
    globalThis.fetch = original;
  }
});
