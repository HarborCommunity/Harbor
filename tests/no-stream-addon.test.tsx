import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createElement } from "react";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const { invalidateUserAddons } = await import("../src/lib/addons.ts");
const { addLocalEntries, clearLocalLibrary } = await import("../src/lib/local-library.ts");
const exhausted = await import("../src/views/play-picker/exhausted-words.ts");

const NONE = "No stream addon is installed.";
const film = { id: "tt1", type: "movie", name: "Dune" };
const offers = (words: string) =>
  [...document.querySelectorAll("button")].some((b) => b.textContent?.startsWith(words));

for (const instantPlay of [true, false]) {
  const where = instantPlay ? "the popup" : "the source list";
  test(`${where} knows that no stream addon is installed and leads to the addons`, async (t) => {
    const harbor = await wholeHarbor(t, {}, { instantPlay }, { brings: ["meta"] });
    await harbor.wants(1);
    await harbor.waits(20);
    assert.ok(harbor.text().includes(NONE), harbor.text().slice(-600));
    assert.ok(offers("Browse addons"));
    assert.ok(!offers("Installed"));
    await harbor.click("Browse addons");
    assert.ok(!harbor.text().includes(NONE));
    assert.ok(offers("Installed"), "the addons are open");
  });

  test(`${where} does not say so when a stream addon found nothing`, async (t) => {
    const harbor = await wholeHarbor(t, {}, { instantPlay });
    await harbor.wants(1);
    await harbor.findsNothing();
    await harbor.waits(20);
    assert.ok(!harbor.text().includes(NONE));
    assert.ok(offers(instantPlay ? "Browse addons" : "Set up a debrid"));
  });

  test(`${where} does not say what is missing when the account gave no list`, async (t) => {
    const harbor = await wholeHarbor(t, {}, { instantPlay });
    const others = globalThis.fetch;
    globalThis.fetch = (async (input: string, init?: RequestInit) =>
      String(input).endsWith("/addonCollectionGet")
        ? new Response("", { status: 503 })
        : others(input, init)) as typeof fetch;
    invalidateUserAddons();
    await harbor.wants(1);
    await harbor.waits(20);
    assert.ok(harbor.text().includes("Could not load sources"), harbor.text().slice(-600));
    assert.doesNotMatch(harbor.text(), /No stream addon|No addon in use/);
  });
}

/** The episode that the tests want, on this PC. */
const ownFile = {
  id: "file-1",
  path: "C:/films/S01E01.mkv",
  filename: "S01E01.mkv",
  title: "A series",
  type: "show" as const,
  season: 1,
  episode: 1,
  tmdbId: 1396,
  imdbId: "tt0903747",
  addedAt: 1,
};

for (const brings of [null, ["meta"]])
  for (const instantPlay of [true, false]) {
    const where = `without ${brings ? "a stream addon" : "any addon"}, ${instantPlay ? "started" : "opened"}`;
    const settings = { instantPlay, localPlaybackMode: "stream" as const };
    const looks = async (t: TestContext) => {
      const harbor = await wholeHarbor(t, {}, settings, { brings });
      await harbor.wants(1);
      await harbor.waits(20);
      return harbor.text();
    };

    test(`an own file is offered ${where}`, async (t) => {
      addLocalEntries([ownFile], true);
      t.after(clearLocalLibrary);
      const said = await looks(t);
      assert.match(said, /S01E01\.mkv/);
      assert.doesNotMatch(said, /No streaming sources yet|Report a bug/);
    });

    test(`nothing hides what is missing when there is no own file ${where}`, async (t) => {
      assert.match(await looks(t), brings ? /No stream addon/ : /No streaming sources yet/);
    });
  }

/** The dialogs that Big Picture opens, with what it hands them. */
async function dialogsOf(own: object = {}, more: object = {}, tried = 0) {
  const seen: [string, any][] = [];
  const s = {
    streams: [],
    total: 0,
    localFiles: [],
    homeServerCopies: [],
    homeServerConnections: [],
    homeServerItems: [],
    result: { picker: { all: [] }, raw: { addon: [], library: [] } },
    addons: [],
    debrids: [],
    addonQuorum: { queriedAddonIds: [] },
    noStreamAddon: false,
    unreadAddons: false,
    ...own,
    ...more,
  };
  const { BpStreams } = evaluateModule(
    "src/views/big-picture/bp-streams.tsx",
    quietImports({
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
      "@/hooks/use-media-server-health": { useMediaServerHealth: () => ({}) },
      "@/lib/media-server/playback-policy": { decidePlaybackSource: () => ({}) },
      "@/views/play-picker/exhausted-words": exhausted,
      "@/views/play-picker/use-remote-pick": {
        useRemotePick: () => ({ blocked: false, waiting: false }),
        usePlayRemoteMatch: () => {},
      },
      "./bp-back": { pushBpBack: () => () => {} },
      "./bp-i18n": { useBpT: () => (key: string) => key },
      "./use-bp-page-modal": { useBpPageModal: () => () => {} },
      "./use-bp-streams": { useBpStreams: () => s },
      "./use-bp-stream-play": {
        useBpStreamPlay: () => ({ autoExhausted: true, autoTriedCount: tried }),
      },
      "./bp-stream-dialogs": {
        BpAutoExhaustedDialog: (props: unknown) => (seen.push(["exhausted", props]), null),
        BpNoSourcesDialog: (props: unknown) => (seen.push(["no sources", props]), null),
      },
    }),
  );
  await withDomPage((page) => page.render(createElement(BpStreams, { meta: film })));
  return seen;
}

test("Big Picture hands its dialog what was tried, what came and what is missing", async () => {
  const [[, { outcome }]] = await dialogsOf(
    {
      result: {
        picker: { all: [{}, {}, {}] },
        raw: { addon: [{}, {}, {}, {}], library: [{}] },
        addonErrors: [{ name: "One" }, { name: "One" }, { name: "Two" }],
      },
      debrids: [{}],
      addonQuorum: { queriedAddonIds: ["one", "two"] },
    },
    { noStreamAddon: true, unreadAddons: true },
    2,
  );
  assert.deepEqual(outcome, {
    tried: 2,
    found: 3,
    rawCount: 5,
    down: ["One", "Two"],
    unread: true,
    addonCount: 2,
    debridCount: 1,
    noStreamAddon: true,
  });
});

test("a search that broke off is not one that found nothing", async () => {
  const unread = async (more: object) => (await dialogsOf(more))[0][1].outcome.unread;
  assert.equal(await unread({}), false);
  assert.equal(await unread({ result: null }), true);
  assert.equal(await unread({ addons: null }), true);
});

test("Big Picture covers no own copy with a dialog about missing sources", async () => {
  const some = { result: { picker: { all: [{}] }, raw: { addon: [{}], library: [] } } };
  const names = async (more: object) => (await dialogsOf(more)).map(([name]) => name);
  assert.deepEqual(await names({}), ["exhausted"]);
  assert.deepEqual(await names({ noSources: true }), ["no sources"]);
  for (const own of [{ localFiles: [ownFile] }, { homeServerCopies: [{ id: "copy" }] }]) {
    assert.deepEqual(await names(own), []);
    assert.deepEqual(await names({ ...own, noSources: true }), []);
    assert.deepEqual(await names({ ...own, ...some }), ["exhausted"], "there is more to pick from");
  }
});

test("Big Picture learns from the addons whether one brings streams", async () => {
  for (const known of [
    { noStreamAddon: true, unreadAddons: false },
    { noStreamAddon: false, unreadAddons: true },
  ]) {
    let learned: unknown;
    const { useBpStreams } = evaluateModule(
      "src/views/big-picture/use-bp-streams.ts",
      quietImports({
        "@/lib/settings": { useSettings: () => ({ settings: {} }) },
        "@/lib/auth": { useAuth: () => ({}) },
        "@/lib/debrid/registry": { useDebridClients: () => [] },
        "@/lib/media-server/index-store": { mediaServerItems: async () => [] },
        "@/lib/media-server/selectors": {
          matchingServerItems: () => [],
          serverPlayableCopies: () => [],
        },
        "@/lib/together/provider": { useTogether: () => ({ snapshot: {} }) },
        "@/views/play-picker/use-addons": { useAddons: () => ({ addons: [], ...known }) },
        "@/views/play-picker/use-imdb-id": { useImdbId: () => ({ id: null }) },
        "@/views/play-picker/use-pipeline-result": { usePipelineResult: () => ({}) },
        "./bp-stream-filters": { useBpStreamFilters: () => ({ total: 0 }) },
      }),
    );
    const Asks = () => {
      const { noStreamAddon, unreadAddons, noSources } = useBpStreams({ meta: film });
      learned = { noStreamAddon, unreadAddons, noSources };
      return null;
    };
    await withDomPage((page) => page.render(createElement(Asks)));
    const noSources = !known.unreadAddons;
    assert.deepEqual(learned, { ...known, noSources }, "an unread list is not an empty one");
  }
});
