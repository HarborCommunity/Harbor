import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createElement } from "react";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";
import { act } from "./helpers/picker-dom.tsx";
import { settle } from "./helpers/window-keys.tsx";
import "./_indexeddb-stub.ts";

const { activeProfileId } = await import("../src/lib/active-profile-id.ts");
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
    assert.ok(offers("Browse addons"));
    assert.equal(offers("Set up a debrid"), !instantPlay);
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

test("nothing is called missing before Harbor knows whether the film is downloaded", async (t) => {
  const { enqueueManagedDownload } = await import("../src/lib/download/downloads-store.ts");
  const metaId = "tt0111161";
  enqueueManagedDownload({
    metaId,
    title: "A film",
    path: "C:/a",
    format: "epub",
    run: async () => {},
  });
  for (const instantPlay of [true, false])
    for (const [answer, missing] of [
      [true, false],
      [false, true],
    ]) {
      let tell: (there: boolean) => void = () => {};
      const isThere = new Promise<boolean>((done) => (tell = done));
      const settings = { instantPlay, localPlaybackMode: "stream" as const };
      const harbor = await wholeHarbor(t, { "plugin:fs|exists": () => isThere }, settings, {
        brings: null,
      });
      await harbor.wantsFilm(metaId);
      await harbor.waits(5);
      const says = () => /No streaming sources yet|No stream addon/.test(harbor.text());
      assert.equal(says(), false, "Harbor still looks");
      tell(answer);
      await harbor.waits(5);
      const covers = /No streaming sources yet/.test(harbor.text());
      assert.equal(covers, missing, harbor.text().slice(-400));
      await harbor.closes();
    }
});

/** A home server with this film. The picker learns what it has when the test says so. */
async function homeServerWith(t: TestContext, imdbId: string) {
  const real = globalThis.indexedDB;
  const place = (value: object) =>
    Object.defineProperty(globalThis, "indexedDB", { configurable: true, value });
  t.after(() => place(real));
  const id = `home-${imdbId}`;
  const { putMediaServerItems } = await import("../src/lib/media-server/index-store.ts");
  const { saveMediaServerConnection } = await import("../src/lib/media-server/connections.ts");
  await putMediaServerItems([
    {
      id: "film",
      connectionId: id,
      libraryId: "films",
      kind: "movie",
      title: "A film",
      identity: { imdbId },
      versions: [{ id: "v1", name: "Film from home", directPlayable: true }],
      updatedAt: 1,
    } as never,
  ]);
  let tell: () => void = () => {};
  const told = new Promise<void>((done) => (tell = done));
  let isRemote = true;
  const open = (name: string, version: number) => {
    if (name !== "harbor-media-servers") return real.open(name, version);
    const asked: { onsuccess?: () => void; onerror?: () => void; result?: unknown } = {};
    // The remote looks there first. Without an answer it opens the picker.
    if (isRemote) {
      isRemote = false;
      queueMicrotask(() => asked.onerror?.());
      return asked;
    }
    void told.then(() => {
      const answer = real.open(name, version);
      answer.onsuccess = () => {
        asked.result = answer.result;
        asked.onsuccess?.();
      };
    });
    return asked;
  };
  place({ open });
  return {
    tell,
    signsIn: () =>
      saveMediaServerConnection({
        id,
        profileId: activeProfileId(),
        provider: "jellyfin",
        name: "Home",
        origin: "http://home.example:8096",
        userId: "user",
        enabled: true,
      } as never),
  };
}

for (const instantPlay of [true, false])
  for (const has of [true, false])
    test(`nothing is called missing before the home servers answer, ${instantPlay ? "started" : "opened"}, ${has ? "with" : "without"} a copy`, async (t) => {
      const metaId = "tt0111161";
      const harbor = await wholeHarbor(t, {}, { instantPlay }, { brings: null });
      const server = await homeServerWith(t, has ? metaId : "tt0068646");
      server.signsIn();
      await harbor.wantsFilm(metaId);
      await harbor.waits(2);
      const says = /No streaming sources yet|No stream addon|No sources found/;
      assert.doesNotMatch(harbor.text(), says, "Harbor still looks");
      server.tell();
      await harbor.waits(2);
      assert.equal(/No streaming sources yet/.test(harbor.text()), !has);
      if (!instantPlay) assert.equal(/Film from home/.test(harbor.text()), has);
    });

const ownFilm = {
  ...ownFile,
  id: "file-2",
  path: "C:/films/A.film.mkv",
  filename: "A.film.mkv",
  title: "A film",
  type: "movie" as const,
  season: undefined,
  episode: undefined,
  tmdbId: 238,
  imdbId: "tt0068646",
};

test("whoever wants to download a film again is told that nothing can find it", async (t) => {
  addLocalEntries([ownFilm], true);
  t.after(clearLocalLibrary);
  const settings = { instantPlay: false, localPlaybackMode: "stream" as const };
  const harbor = await wholeHarbor(t, {}, settings, { brings: null });
  // In a narrow window the menu has the download, also for a film that is there.
  t.mock.getter(window.Element.prototype, "scrollWidth", () => 1_000);
  await harbor.opensFilm(ownFilm.imdbId);
  // Two buttons have that name. One of them opens the menu with the download.
  const menus = [...document.querySelectorAll("button")].filter(
    (b) => b.ariaLabel === "More actions",
  );
  for (const menu of menus) if (!offers("Download for offline")) await act(() => menu.click());
  await harbor.click("Download for offline");
  await harbor.waits(5);
  assert.match(harbor.text(), /No streaming sources yet/);
});

test("an own file does not hide that Harbor starts none of the sources by itself", async (t) => {
  addLocalEntries([ownFile], true);
  t.after(clearLocalLibrary);
  const settings = { instantPlay: true, localPlaybackMode: "stream" as const };
  const harbor = await wholeHarbor(t, {}, settings);
  await harbor.wants(1);
  // Too few have it for Harbor to start it unasked.
  const title = "A.Series.S01E01.1080p.mkv\n👤 1";
  await harbor.finds({ name: "One", title, infoHash: "a".repeat(40) });
  await harbor.waits(5);
  assert.match(harbor.text(), /No source starts by itself/, harbor.text().slice(-500));
});

test("a stream addon that is switched off is not one to install", async (t) => {
  const { setAddonEnabled } = await import("../src/lib/addon-store.ts");
  for (const instantPlay of [true, false]) {
    const harbor = await wholeHarbor(t, {}, { instantPlay });
    setAddonEnabled("https://streams.example/manifest.json", false);
    await harbor.wants(1);
    await harbor.waits(20);
    assert.match(harbor.text(), /No addon in use can find sources/);
    assert.doesNotMatch(harbor.text(), /No streaming sources yet|No stream addon is installed/);
    await harbor.closes();
  }
});

for (const instantPlay of [true, false])
  test(`${instantPlay ? "the popup" : "the source list"} leads to the Nuvio sign-in when that has expired`, async (t) => {
    const { withNuvio } = await import("./helpers/addon-accounts.ts");
    const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
    const settings = { instantPlay, accountProvider: "nuvio" as const };
    const harbor = await wholeHarbor(t, {}, settings, { brings: ["meta"] });
    localStorage.setItem("harbor.account-provider", "nuvio");
    withNuvio();
    saveNuvioState({ ...loadNuvioState(), session: null });
    await harbor.wants(1);
    await harbor.waits(20);
    assert.match(harbor.text(), /Your Nuvio sign-in has expired/, harbor.text().slice(-600));
    assert.doesNotMatch(harbor.text(), /No stream addon|cannot tell whether/);
    await harbor.click("Open settings");
    await harbor.waits(5);
    assert.ok(offers("Connect Nuvio"), harbor.text().slice(-600));
  });

test("Try again also asks for the list that the account did not give", async (t) => {
  const harbor = await wholeHarbor(t, {}, { instantPlay: false });
  const others = globalThis.fetch;
  let down = true;
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    down && String(input).endsWith("/addonCollectionGet")
      ? new Response("", { status: 503 })
      : others(input, init)) as typeof fetch;
  invalidateUserAddons();
  await harbor.wants(1);
  await harbor.waits(1);
  assert.match(harbor.text(), /Could not load sources/);
  assert.equal(harbor.isLooking(), false);
  down = false;
  // Home behind it has a button of that name too.
  const again = [...document.querySelectorAll("button")].filter(
    (b) =>
      b.textContent === "Try again" &&
      b.parentElement?.textContent?.includes("cannot tell whether"),
  );
  assert.equal(again.length, 1);
  await act(() => again[0].click());
  // Less than Home waits before it asks again by itself.
  await settle();
  assert.equal(harbor.isLooking(), true, "the addon of the account is asked");
});

test("Try again in the popup searches with the list that came and starts what it finds", async (t) => {
  const desktop = { mpv_probe: () => ({ available: true }) };
  const harbor = await wholeHarbor(t, desktop, { instantPlay: true });
  const others = globalThis.fetch;
  let down = true;
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    down && String(input).endsWith("/addonCollectionGet")
      ? new Response("", { status: 503 })
      : others(input, init)) as typeof fetch;
  invalidateUserAddons();
  await harbor.wants(1);
  await harbor.waits(1);
  assert.match(harbor.text(), /Could not load sources/);
  down = false;
  const again = [...document.querySelectorAll("button")].filter(
    (b) =>
      b.textContent === "Try again" &&
      b.closest("main")?.textContent?.includes("cannot tell whether"),
  );
  assert.equal(again.length, 1);
  await act(() => again[0].click());
  await settle();
  assert.equal(harbor.isLooking(), true, "the addon of the account is asked");
  assert.doesNotMatch(harbor.text(), /Could not load sources/);
  await harbor.finds();
  await harbor.waits(5);
  assert.equal(harbor.hasFilm(), true, harbor.text().slice(-400));
});

let onTv = false;
/** What the last text of Big Picture called the title. */
let named = "";

/** The dialogs that Big Picture opens with what it hands them. Beside them: what its source list says. */
async function dialogsOf(own: object = {}, more: object = {}, tried = 0, props: object = {}) {
  const seen: [string, any][] = [];
  const s = {
    streams: [],
    total: 0,
    localFiles: [],
    homeServerCopies: [],
    homeServerConnections: [],
    homeServerItems: [],
    homeServersLoaded: true,
    result: { picker: { all: [] }, raw: { addon: [], library: [] } },
    addons: [],
    debrids: [],
    addonQuorum: { queriedAddonIds: [] },
    noStreamAddon: false,
    unreadAddons: false,
    signInRanOut: false,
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
      "./bp-i18n": {
        useBpT: () => (key: string, vars?: { title?: string }) => {
          if (vars?.title) named = vars.title;
          return key;
        },
      },
      "./use-bp-page-modal": { useBpPageModal: () => () => {} },
      "./use-bp-streams": { useBpStreams: () => s },
      "./use-bp-stream-play": {
        useBpStreamPlay: () => ({ autoExhausted: true, autoTriedCount: tried }),
      },
      "./bp-stream-dialogs": {
        BpAutoExhaustedDialog: (props: unknown) => (seen.push(["exhausted", props]), null),
        BpNoSourcesDialog: (props: unknown) => (seen.push(["no sources", props]), null),
        useLeaveForAddons: () => () => {},
        useLeaveForNuvio: () => (onTv ? null : () => {}),
      },
    }),
  );
  const list = { said: "", buttons: [] as string[] };
  await withDomPage(async (page) => {
    await page.render(createElement(BpStreams, { meta: film, ...props }));
    list.said = page.document.body.textContent ?? "";
    list.buttons = [...page.document.querySelectorAll("button")].map((b) => b.textContent ?? "");
  });
  return Object.assign(seen, list);
}

test("the source list of Big Picture says why it is empty and leads on", async () => {
  const asked = { addonQuorum: { queriedAddonIds: ["one"] } };
  const failed = {
    picker: { all: [] },
    raw: { addon: [], library: [] },
    addonErrors: [{ name: "One" }],
  };
  const ways = (buttons: string[]) => buttons.filter((b) => /^(Browse addons|Try again)$/.test(b));
  for (const [more, words, way] of [
    [{ noStreamAddon: true }, NONE, "Browse addons"],
    [asked, "No addon has a source for {title}.", "Browse addons"],
    [{ unreadAddons: true }, "Could not load sources", "Try again"],
    [{ ...asked, result: failed }, "{name} could not be reached", "Try again"],
  ] as const) {
    const { said, buttons } = await dialogsOf(more);
    assert.ok(said.includes(words), said);
    assert.deepEqual(ways(buttons), [way], words);
  }
  const over = await dialogsOf({ noStreamAddon: true }, {}, 0, { mode: "switch" });
  assert.ok(over.said.includes(NONE), over.said);
  assert.deepEqual(ways(over.buttons), [], "nobody is led away from a film that runs");
});

test("Big Picture names an episode as the lists in the player do, in its list and in its dialog", async () => {
  const asked = { addonQuorum: { queriedAddonIds: ["one"] } };
  const part = { season: 4, episode: 2, kitsuStreamId: "kitsu:46903:2" };
  for (const [episode, name] of [
    [{ season: 1, episode: 2 }, "Dune S1E02"],
    [part, "Dune S2E02"],
  ] as const) {
    const seen = await dialogsOf(asked, {}, 0, { episode });
    const [[, { title }]] = seen;
    assert.deepEqual([named, title], [name, name]);
    assert.ok(seen.said.includes(name), seen.said);
  }
});

test("Big Picture learns that the Nuvio sign-in ran out", async () => {
  const ranOut = { unreadAddons: true, signInRanOut: true };
  const seen = await dialogsOf(ranOut);
  assert.ok(seen.said.includes("Your Nuvio sign-in has expired."), seen.said);
  assert.ok(!seen.buttons.includes("Try again"));
  const LEAVE = "Leave Big Picture and open settings";
  assert.ok(seen.buttons.includes(LEAVE));
  const over = await dialogsOf(ranOut, {}, 0, { mode: "switch" });
  assert.ok(!over.buttons.includes(LEAVE), "nobody is led away from a film that runs");
  assert.equal(seen[0][1].outcome.signInRanOut, true);
  onTv = true;
  const tv = await dialogsOf(ranOut).finally(() => (onTv = false));
  assert.ok(!tv.buttons.includes(LEAVE), "a TV has no other settings");
});

test("the source list of Big Picture looks on until it knows the home servers", async () => {
  const { said, buttons } = await dialogsOf({ noStreamAddon: true, homeServersLoaded: false });
  assert.ok(said.includes("Looking for sources"), said);
  assert.ok(!said.includes(NONE), said);
  assert.ok(!buttons.includes("Browse addons"));
});

test("the source list of Big Picture offers to loosen the filters only when they hid something", async () => {
  const strict = { canLoosen: true, strictMode: true, forceShowAll: false };
  const looser = async (addon: object[]) => {
    const result = { picker: { all: [] }, raw: { addon, library: [] } };
    const { buttons } = await dialogsOf({ ...strict, result });
    return buttons.filter((b) => /^(Search wider|Show everything)$/.test(b));
  };
  assert.deepEqual(await looser([]), []);
  assert.deepEqual(await looser([{}]), ["Search wider", "Show everything"]);
});

test("the source list of Big Picture speaks of the search, not of what was tried", async () => {
  const asked = { addonQuorum: { queriedAddonIds: ["one"] } };
  const { said } = await dialogsOf(asked, {}, 2);
  assert.ok(said.includes("No addon has a source for {title}."), said);
  assert.ok(!said.includes("No source played"), said);
});

test("Big Picture calls nothing missing before it knows the home servers", async () => {
  const names = async (more: object) =>
    (await dialogsOf({ homeServersLoaded: false, ...more })).map(([name]) => name);
  assert.deepEqual(await names({}), []);
  assert.deepEqual(await names({ noSources: true }), []);
  const some = { result: { picker: { all: [{}] }, raw: { addon: [{}], library: [] } } };
  assert.deepEqual(await names(some), ["exhausted"], "that one is about sources that are there");
});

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
    signInRanOut: false,
    inCinemas: false,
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

test("Big Picture hands Try again to its dialog", async () => {
  let again = 0;
  const [[, { onTryAgain }]] = await dialogsOf({ unreadAddons: true, refresh: () => again++ });
  onTryAgain();
  assert.equal(again, 1);
});

test("a new search in Big Picture may start something, unless one was started before", async () => {
  let fired = { current: false };
  const { useBpStreamPlay } = evaluateModule(
    "src/views/big-picture/use-bp-stream-play.ts",
    quietImports({
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
      "@/lib/view": { useView: () => ({}) },
      "@/lib/together/provider": { useTogether: () => ({ snapshot: {}, wasInvitedTo() {} }) },
      "@/views/play-picker/use-room-invite": { useRoomInvite: () => ({}) },
      "@/views/play-picker/use-pick-handler": { usePickHandler: () => ({}) },
      "@/views/play-picker/use-auto-candidates": { useAutoCandidates: () => [] },
      "@/views/play-picker/use-auto-fire": {
        useAutoFire: (args: { autoFiredRef: typeof fired }) => void (fired = args.autoFiredRef),
      },
    }),
  );
  let exhausted = false;
  const Plays = ({ done, at }: { done: boolean; at: number }) => {
    const [s] = [{ streams: [], addons: [], result: null, done, pipelineStartedAt: at }];
    exhausted = useBpStreamPlay({ meta: film, autoPlay: true, s }).autoExhausted;
    return null;
  };
  await withDomPage(async (page) => {
    const after = async (done: boolean, at: number) => {
      await page.render(createElement(Plays, { done, at }));
      return exhausted;
    };
    assert.equal(await after(true, 1), true);
    assert.equal(await after(false, 2), false, "it looks again");
    assert.equal(await after(true, 2), true);
    assert.equal(await after(true, 3), true, "a stored list is there at once");
    fired.current = true;
    assert.equal(await after(false, 4), true);
  });
});

test("Big Picture waits half a minute for the home servers, not for ever", async (t) => {
  const { useBpStreams } = evaluateModule(
    "src/views/big-picture/use-bp-streams.ts",
    quietImports({
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
      "@/lib/auth": { useAuth: () => ({}) },
      "@/lib/debrid/registry": { useDebridClients: () => [] },
      "@/lib/media-server/index-store": { mediaServerItems: () => new Promise(() => {}) },
      "@/lib/together/provider": { useTogether: () => ({ snapshot: {} }) },
      "@/views/play-picker/use-addons": { useAddons: () => ({ addons: [] }) },
      "@/views/play-picker/use-imdb-id": { useImdbId: () => ({ id: null }) },
      "@/views/play-picker/use-pipeline-result": { usePipelineResult: () => ({}) },
      "./bp-stream-filters": { useBpStreamFilters: () => ({ total: 0 }) },
    }),
  );
  let loaded = false;
  const Looks = () => {
    loaded = useBpStreams({ meta: film }).homeServersLoaded;
    return null;
  };
  await withDomPage(async (page) => {
    const waits: [() => void, number][] = [];
    t.mock.method(page.window, "setTimeout", (run: () => void, ms: number) =>
      waits.push([run, ms]),
    );
    await page.render(createElement(Looks));
    assert.equal(loaded, false);
    const wait = waits.find(([, ms]) => ms === 30_000);
    assert.ok(wait, "nothing ends the wait");
    await page.act(() => wait[0]());
    assert.equal(loaded, true);
  });
});

test("Big Picture learns from the addons whether one brings streams and asks again for unread lists", async () => {
  for (const known of [
    { noStreamAddon: true, unreadAddons: false, signInRanOut: false },
    { noStreamAddon: false, unreadAddons: true, signInRanOut: true },
    { noStreamAddon: false, unreadAddons: false, signInRanOut: false },
  ]) {
    let learned: unknown;
    const calls: string[] = [];
    const { useBpStreams } = evaluateModule(
      "src/views/big-picture/use-bp-streams.ts",
      quietImports({
        "@/lib/settings": { useSettings: () => ({ settings: {} }) },
        "@/lib/auth": { useAuth: () => ({}) },
        "@/lib/debrid/registry": { useDebridClients: () => [] },
        "@/lib/media-server/index-store": {
          mediaServerItems: () => Promise.reject(new Error("no database")),
        },
        "@/lib/media-server/selectors": {
          matchingServerItems: () => [],
          serverPlayableCopies: () => [],
        },
        "@/lib/together/provider": { useTogether: () => ({ snapshot: {} }) },
        "@/views/play-picker/use-addons": {
          useAddons: () => ({ addons: [], ...known, readAgain: () => calls.push("lists") }),
        },
        "@/views/play-picker/use-imdb-id": { useImdbId: () => ({ id: null }) },
        "@/views/play-picker/use-pipeline-result": {
          usePipelineResult: () => ({ refresh: () => calls.push("sources") }),
        },
        "./bp-stream-filters": { useBpStreamFilters: () => ({ total: 0 }) },
      }),
    );
    let asksAgain = () => {};
    const Asks = () => {
      const s = useBpStreams({ meta: film });
      const { noStreamAddon, unreadAddons, signInRanOut, noSources, homeServersLoaded } = s;
      asksAgain = s.refresh;
      learned = { noStreamAddon, unreadAddons, signInRanOut, noSources, homeServersLoaded };
      return null;
    };
    await withDomPage((page) => page.render(createElement(Asks)));
    // Neither an unread list nor a stream addon that is switched off is an empty list.
    const noSources = known.noStreamAddon;
    assert.deepEqual(learned, { ...known, noSources, homeServersLoaded: true });
    asksAgain();
    assert.deepEqual(calls, known.unreadAddons ? ["lists", "sources"] : ["sources"]);
  }
});
