import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { elfProductFor } from "../src/lib/addons-store/elfhosted.ts";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const meta = { id: "tt1", type: "movie", name: "Dune" };
const NONE = "No stream addon is installed.";
const UNASKED = "No addon in use can find sources for this title.";
const LIKELY = "Often it is one of these:";
const BROWSE = "Browse addons";
const WIDER = "Show everything anyway";
const SETTINGS = "Open settings";
const SIGN_IN = "Your Nuvio sign-in has expired. Sign in again in Settings.";
const keys = new Set<string>();
/** What the last text called the title. */
let named = "";
let mailed = "";
const t = (key: string, vars?: { title?: string }) => {
  keys.add(key);
  named = vars?.title ?? named;
  return key;
};

/** Who looks, on what and which pages they opened. */
const who = {
  kid: null as object | null,
  locked: false,
  hidden: true,
  tv: false,
  primary: true,
  allowed: false,
};
let opened: string[] = [];
let left: string[] = [];
const as = async (some: Partial<typeof who>, run: () => Promise<void>) => {
  const before = { ...who };
  Object.assign(who, some);
  await run().finally(() => Object.assign(who, before));
};

const load = (file: string, known: Record<string, unknown> = {}) =>
  evaluateModule(
    `src/views/${file}`,
    quietImports({
      "@/lib/i18n": { useT: () => t },
      "@/lib/view": {
        useView: () => ({
          goBack() {},
          setView: (view: string) => opened.push(view),
          openSettings: (...place: string[]) => opened.push(`settings: ${place.join(" ")}`),
        }),
      },
      "@/lib/parental": {
        useParental: () => ({ locked: who.locked, hiddenTabs: { addons: who.hidden } }),
      },
      "@/lib/profiles": { useActiveKid: () => who.kid },
      "@/lib/big-picture": {
        exitBigPicture() {},
        visitFromBigPicture: (view: string) => left.push(view),
      },
      "@/lib/sfx": { SFX: { click() {}, close() {} } },
      "@/lib/window": { openUrl: (url: string) => (mailed = decodeURIComponent(url)) },
      "./picker-utils": { groupRejections: () => [] },
      ...known,
    }),
  );

const exhausted = load("play-picker/exhausted-words.ts", {
  "@/lib/providers/kitsu": await import("../src/lib/providers/kitsu.ts"),
  "@/lib/streams/anime-identity-core": await import("../src/lib/streams/anime-identity-core.ts"),
});
const browse = load("play-picker/use-browse-addons.ts", {
  "@/lib/active-profile-id": { activeProfileIsPrimary: () => who.primary },
  "@/lib/profiles/privileges": await import("../src/lib/profiles/privileges.ts"),
  "@/lib/settings": {
    useSettings: () => ({
      settings: {
        accountProvider: "nuvio",
        nuvioSecondaryPrivileges: { canViewProviderAccount: who.allowed },
      },
    }),
  },
});
const { NoSourcesConfiguredModal } = load("play-picker/no-sources-modal.tsx", {
  "./use-browse-addons": browse,
});
const { AutoExhaustedModal } = load("play-picker/auto-exhausted-modal.tsx", {
  "./exhausted-words": exhausted,
});
const { PickerEmptyLadder } = load("play-picker/picker-empty-ladder.tsx", {
  "./empty-states": load("play-picker/empty-states.tsx", { "./exhausted-words": exhausted }),
  "./exhausted-words": exhausted,
});
const { InstalledPane } = load("addons/installed-pane.tsx");

const nothingFound = evaluateModule(
  "src/components/player/nothing-found.tsx",
  quietImports({ "@/lib/i18n": { useT: () => t } }),
);

/** The sources of an episode in the player, after a search that came to `search`. */
const episodeSources = (
  search: object | ((asked: object) => object),
  lists: object = {},
  debrids: object[] = [{}],
) =>
  evaluateModule(
    "src/components/player/episode-panel/streams-view.tsx",
    quietImports({
      "@/lib/auth": { useAuth: () => ({}) },
      "@/lib/i18n": { useT: () => t },
      "@/lib/settings": { useSettings: () => ({ settings: { streamFilterLevel: "strict" } }) },
      "@/lib/debrid/registry": { useDebridClients: () => debrids },
      "../nothing-found": nothingFound,
      "@/views/play-picker/exhausted-words": exhausted,
      "@/views/play-picker/use-addons": {
        useAddons: () => ({ addons: [], noStreamAddon: false, unreadAddons: false, ...lists }),
      },
      "@/views/play-picker/use-imdb-id": { useImdbId: () => ({}) },
      "@/views/play-picker/use-pipeline-result": {
        usePipelineResult: (asked: object) => ({
          loading: false,
          pipelineDone: true,
          addonQuorum: { queriedAddonIds: ["one"] },
          ...(typeof search === "function" ? search(asked) : search),
        }),
      },
    }),
  ).StreamsView;
const NOTHING_CAME = { picker: { all: [] }, raw: { addon: [], library: [] } };
const ALL_HIDDEN = { ...NOTHING_CAME, raw: { addon: [{}], library: [] } };
// The same ones at every drawing, as the hooks give them.
const DEBRIDS = [{}];
const IDS = ["tt1"];
const { BpNoSourcesDialog, BpAutoExhaustedDialog } = load("big-picture/bp-stream-dialogs.tsx", {
  "./bp-back": { pushBpBack: () => () => {} },
  "./bp-i18n": { useBpT: () => t },
  "./bp-logic": { bpTvShell: () => who.tv },
  "@/views/play-picker/exhausted-words": exhausted,
  "@/views/play-picker/use-browse-addons": browse,
});

const ADDONS =
  /torrentio|sootio|media\s?fusion|\bcomet\b|aio[\s-]?streams|knight\s?crawler|debridio|\borion\b|easynews|peerflix/i;

function assertNamesNone(text: string, where = text) {
  assert.doesNotMatch(text, ADDONS, where);
  // Nuvio is an account as well. The help may speak of that one.
  assert.equal(elfProductFor({ name: text.replace(/Nuvio(?! Streams)/g, "") }), null, where);
}

/** The words of an element. Those of two elements do not run together, as they do in textContent. */
const wordsOf = (node: Node): string =>
  [...node.childNodes]
    .map((n) => (n.nodeType === 3 ? n.textContent : ` ${wordsOf(n)} `))
    .join("")
    .replace(/\s+/g, " ");

/** What a person reads on one screen and may press there, in the desktop app unless told otherwise. */
async function read(component: any, props: object, press?: string, desktop = true) {
  let said = "";
  let points: string[] = [];
  let buttons: string[] = [];
  await withDomPage(async (page) => {
    if (desktop) Object.assign(page.window, { __TAURI_INTERNALS__: {} });
    await page.render(createElement(component, props));
    said = wordsOf(page.document.body).trim();
    points = [...page.document.querySelectorAll("li")].map((li) => li.textContent ?? "");
    const all = [...page.document.querySelectorAll("button")];
    buttons = all.map((b) => b.textContent ?? "");
    if (!press) return;
    const button = all.find((b) => b.textContent?.includes(press));
    assert.ok(button, `no button ${press}`);
    await page.act(() => button.click());
  });
  return { said, points, buttons };
}

const onBrowseAddons = () => opened.push("addons");
const onSignIn = () => opened.push("sign in");
const ladder = (more: object = {}) => ({
  meta,
  otherTitles: null,
  result: null,
  streams: [],
  silent: [],
  addonsSettled: true,
  pipelineDone: true,
  streamIds: ["tt1"],
  debridCount: 1,
  addonCount: 1,
  noStreamAddon: false,
  unreadAddons: false,
  signInRanOut: false,
  allCount: 0,
  rawCount: 0,
  onBrowseAddons,
  onSignIn,
  ...more,
});
const outcome = (more: object = {}) => ({
  tried: 0,
  found: 0,
  rawCount: 0,
  down: [],
  unread: false,
  addonCount: 1,
  debridCount: 1,
  noStreamAddon: false,
  signInRanOut: false,
  inCinemas: false,
  ...more,
});
/** The popup of the desktop and the dialog of Big Picture. */
const popups = (more: object = {}) =>
  [
    [AutoExhaustedModal, { meta, outcome: outcome(more), onBrowseAddons, onSignIn }],
    [BpAutoExhaustedDialog, { title: "Dune", outcome: outcome(more) }],
  ] as const;

const tips = [
  await read(PickerEmptyLadder, ladder({ meta: { ...meta, id: "kitsu:1" } })),
  await read(PickerEmptyLadder, ladder()),
  await read(PickerEmptyLadder, ladder(), undefined, false),
];
const states = [
  {},
  { debridCount: 0 },
  { noStreamAddon: true },
  { addonCount: 0 },
  { unread: true },
  { unread: true, signInRanOut: true },
  { down: ["One"] },
  { rawCount: 2 },
  { rawCount: 2, inCinemas: true },
  { rawCount: 2, found: 2 },
  { rawCount: 2, found: 2, tried: 2 },
];
const screens = [
  ...tips,
  await read(PickerEmptyLadder, ladder({ debridCount: 0 })),
  await read(PickerEmptyLadder, ladder({ noStreamAddon: true })),
  await read(PickerEmptyLadder, ladder({ addonCount: 0 })),
  await read(PickerEmptyLadder, ladder({ unreadAddons: true })),
  await read(NoSourcesConfiguredModal, { meta }),
  await read(BpNoSourcesDialog, { title: "Dune" }),
  await read(InstalledPane, { installed: [] }),
];
for (const state of states)
  for (const [view, props] of popups(state)) screens.push(await read(view, props));

test("help for a missing source names no stream addon", () => {
  assert.equal(new Set(tips.map((tip) => tip.said)).size, 3, "each tip is on screen once");
  for (const { said } of screens) {
    assert.ok(said.length > 20, `the screen says only "${said}"`);
    assertNamesNone(said);
  }
});

test("the names of stream addons are noticed, also in other languages", () => {
  for (const name of ["StremThru, Jackettio", "Torrentio", "KnightCrawler", "Nuvio Streams"])
    assert.throws(() => assertNamesNone(`Installiere ein Stream-Add-on (${name}).`), name);
  assertNamesNone("Melde dich bei Nuvio an.");
});

test("a name right after another element is noticed too", async () => {
  const lines = ["Harbor got nothing back", "Comet finds more"];
  const Two = () => lines.map((line) => createElement("p", { key: line }, line));
  const { said } = await read(Two, {});
  assert.throws(() => assertNamesNone(said));
});

test("without a stream addon the picker says so and leads to the addons, with or without debrid", async () => {
  for (const debridCount of [0, 1]) {
    opened = [];
    const props = ladder({ debridCount, noStreamAddon: true, addonCount: 0 });
    const { said } = await read(PickerEmptyLadder, props, BROWSE);
    assert.ok(said.includes(NONE), said);
    assert.doesNotMatch(said, /Harbor queried|another stream addon|Set up a debrid|in use/);
    assert.deepEqual(opened, ["addons"]);
  }
});

test("a picker that could ask no addon does not say that it asked", async () => {
  for (const debridCount of [0, 1]) {
    opened = [];
    const { said } = await read(PickerEmptyLadder, ladder({ debridCount, addonCount: 0 }), BROWSE);
    assert.ok(said.includes(UNASKED), said);
    assert.doesNotMatch(said, /Harbor queried|is installed|Set up a debrid/);
    assert.deepEqual(opened, ["addons"]);
  }
});

test("a picker that could not read the addons does not say what is missing", async () => {
  for (const debridCount of [0, 1]) {
    const props = ladder({ debridCount, addonCount: 0, unreadAddons: true });
    const { said } = await read(PickerEmptyLadder, props);
    assert.match(said, /^Could not load sources.*cannot tell whether/);
    assert.doesNotMatch(said, /Harbor queried|is installed|in use|debrid/);
  }
});

test("a picker that asks to try again in a moment has a button for it", async () => {
  for (const more of [{ unreadAddons: true }, { silent: ["One"] }]) {
    let again = 0;
    await read(PickerEmptyLadder, ladder({ ...more, onTryAgain: () => again++ }), "Try again");
    assert.equal(again, 1);
  }
});

test("whoever has to sign in to Nuvio again is told so, not to try again", async () => {
  const ranOut = { signInRanOut: true };
  const list = await read(PickerEmptyLadder, ladder({ ...ranOut, unreadAddons: true }));
  const player = episodeSources({ result: NOTHING_CAME }, { ...ranOut, unreadAddons: true });
  const episode = { season: 1, episode: 2 };
  const all = [list, await read(player, { meta, episode })];
  for (const [view, props] of popups({ ...ranOut, unread: true }))
    all.push(await read(view, props));
  assert.equal(all.length, 4);
  for (const { said, buttons } of all) {
    assert.ok(said.includes("Could not load sources") && said.includes(SIGN_IN), said);
    assert.doesNotMatch(said, /cannot tell whether/);
    assert.ok(!buttons.includes("Try again"), said);
  }
  for (const more of [{ down: ["One"] }, { silent: ["One"] }]) {
    const { headline, words, helps } = exhausted.unansweredWords(t, {
      down: [],
      ...more,
      ...ranOut,
    });
    assert.doesNotMatch(headline, /Could not load/);
    assert.match(words, /cannot tell whether/);
    assert.equal(helps, "again", "that one may answer");
  }
});

test("the desktop leads whoever has to sign in to Nuvio again there and not to a report", async () => {
  const [[popup, props]] = popups({ unread: true, signInRanOut: true });
  const list = ladder({ unreadAddons: true, signInRanOut: true });
  for (const [view, given] of [
    [popup, props],
    [PickerEmptyLadder, list],
  ] as const) {
    opened = [];
    const { buttons } = await read(view, given, SETTINGS);
    assert.equal(buttons[0], SETTINGS);
    assert.ok(!buttons.includes("Report a bug"));
    assert.deepEqual(opened, ["sign in"]);
    const barred = await read(view, { ...given, onSignIn: null });
    assert.ok(!barred.buttons.includes(SETTINGS));
  }
  for (const [view, given] of [...popups({ unread: true }), [PickerEmptyLadder, ladder()] as const])
    assert.ok(!(await read(view, given)).buttons.includes(SETTINGS));
});

test("who may not open the settings is not led to the sign-in", async () => {
  const mayGo = () => browse.useNuvioSignIn() !== null;
  assert.equal(mayGo(), true);
  await as({ kid: {} }, async () => assert.equal(mayGo(), false));
  await as({ locked: true, hidden: false }, async () => assert.equal(mayGo(), false));
  await as({ primary: false }, async () => assert.equal(mayGo(), false));
  await as({ primary: false, allowed: true }, async () => assert.equal(mayGo(), true));
});

test("a debrid service that may answer in a moment is one more thing that is missing", () => {
  const lists = { addons: [], noStreamAddon: false, unreadAddons: true, signInRanOut: true };
  const counts = { tried: 0, found: 0, addonCount: 1, debridCount: 1 };
  const helps = (...codes: string[]) => {
    const debridErrors = codes.map((code) => ({ slug: "one", name: "One", code }));
    const search = exhausted.searchOutcome(meta, lists, { ...NOTHING_CAME, debridErrors }, counts);
    return exhausted.exhaustedWords(t, { title: "Dune", ...search }).helps;
  };
  for (const code of ["network-error", "rate-limited", "upstream-unavailable", "http-503"])
    assert.equal(helps("unauthorized", code), "again", code);
  const refused = ["not-premium", "traffic-limit", "AUTH_BAD_APIKEY", "MUST_BE_PREMIUM"];
  for (const code of ["unauthorized", ...refused, "http-401", "http-403"])
    assert.equal(helps(code), "signIn", code);
});

test("a search that broke off can be tried again, also without a sign-in", () => {
  const lists = { addons: [], noStreamAddon: false, unreadAddons: true, signInRanOut: true };
  const counts = { tried: 0, found: 0, addonCount: 1, debridCount: 1 };
  const helps = (result: object | null) => {
    const search = exhausted.searchOutcome(meta, lists, result, counts);
    return exhausted.exhaustedWords(t, { title: "Dune", ...search }).helps;
  };
  assert.deepEqual([helps(null), helps(NOTHING_CAME)], ["again", "signIn"]);
});

test("the popup and its report name an anime episode as the anime counts it", async () => {
  const reports = async (more: object) => {
    const [[view, props]] = popups();
    named = mailed = "";
    await read(view, { ...props, ...more }, "Report a bug");
    const [, reported] = /no working stream for (.+?)&/.exec(mailed) ?? [];
    return [named, reported];
  };
  const episode = { season: 2, episode: 7 };
  assert.deepEqual(await reports({ episode }), ["Dune S2E07", "Dune S2E07"]);
  const counted = await reports({ episode, absoluteEpisode: 1071 });
  assert.deepEqual(counted, ["Dune E1071", "Dune E1071"]);
});

test("what follows a headline is a sentence of its own", () => {
  for (const state of states)
    assert.doesNotMatch(
      exhausted.exhaustedWords(t, { title: "Dune", ...outcome(state) }).words,
      /^So /,
    );
});

test("a popup that asks to try again in a moment starts on a button for it", async () => {
  for (const more of [{ unread: true }, { down: ["One"] }])
    for (const [view, props] of popups(more)) {
      let again = 0;
      const given = { ...props, onTryAgain: () => again++ };
      const { buttons } = await read(view, given, "Try again");
      assert.equal(again, 1);
      assert.equal(buttons[0], "Try again");
    }
  for (const more of [{}, { rawCount: 3 }, { rawCount: 3, found: 3 }])
    for (const [view, props] of popups(more))
      assert.ok(!(await read(view, props)).buttons.includes("Try again"));
});

test("a picker whose filters hid every source says only that, with or without debrid", async () => {
  for (const debridCount of [0, 1])
    for (const more of [{}, { unreadAddons: true }, { silent: ["One"] }]) {
      const props = ladder({ ...more, debridCount, rawCount: 3 });
      const { said } = await read(PickerEmptyLadder, props);
      assert.match(said, /The filters dropped everything/);
      assert.doesNotMatch(said, /cannot tell whether|debrid/);
    }
});

test("a film that is still in cinemas is called that, with or without debrid", async () => {
  const rejected = Array.from({ length: 3 }, () => ({ reason: "scam-score-9" }));
  const inCinemas = { meta: { ...meta, inTheaters: true }, result: { rejected }, rawCount: 3 };
  for (const debridCount of [0, 1]) {
    const { said } = await read(PickerEmptyLadder, ladder({ ...inCinemas, debridCount }));
    assert.match(said, /^Not out yet/);
    assert.doesNotMatch(said, /The filters dropped|Set up a debrid/);
  }
});

test("the popup calls a film in cinemas what the source list calls it", async () => {
  const rejected = Array.from({ length: 3 }, () => ({ reason: "scam-score-9" }));
  const raw = { addon: [{}, {}, {}], library: [] };
  const known = { addons: [], noStreamAddon: false, unreadAddons: false };
  const counts = { tried: 0, found: 0, addonCount: 1, debridCount: 1 };
  const says = (more: object) =>
    exhausted.searchOutcome({ ...meta, ...more }, known, { raw, rejected }, counts);
  assert.equal(says({}).inCinemas, false);
  const inCinemas = says({ inTheaters: true });
  assert.equal(inCinemas.inCinemas, true);
  for (const [view, props] of popups(inCinemas)) {
    const { said } = await read(view, props);
    assert.match(said, /Not out yet/);
    assert.doesNotMatch(said, /The filters dropped/);
  }
  assert.equal(says({ inTheaters: true, type: "series" }).inCinemas, false, "no series is");
});

test("a film counts as in cinemas only when most of what came is thrown away for it", () => {
  const known = { addons: [], noStreamAddon: false, unreadAddons: false };
  const inCinemas = (bad: number, came: number, found = 0) => {
    const rejected = Array.from({ length: bad }, () => ({ reason: "scam-score-9" }));
    const raw = { addon: Array.from({ length: came }, () => ({})), library: [] };
    const counts = { tried: 0, found, addonCount: 1, debridCount: 1 };
    const film = { ...meta, inTheaters: true };
    return exhausted.searchOutcome(film, known, { raw, rejected }, counts).inCinemas;
  };
  assert.equal(inCinemas(3, 3), true);
  assert.equal(inCinemas(2, 2), false, "two are too few to tell");
  assert.equal(inCinemas(4, 8), true);
  assert.equal(inCinemas(3, 8), false, "most of them are fine");
  assert.equal(inCinemas(3, 4, 1), false, "there is one to pick");
});

test("without debrid the source list leads to a debrid service and to the addons", async () => {
  opened = [];
  const { buttons } = await read(PickerEmptyLadder, ladder({ debridCount: 0 }), BROWSE);
  assert.deepEqual(buttons, ["Set up a debrid", BROWSE]);
  assert.deepEqual(opened, ["addons"]);
  const props = ladder({ debridCount: 0, onBrowseAddons: null });
  assert.deepEqual((await read(PickerEmptyLadder, props)).buttons, ["Set up a debrid"]);
});

test("nobody is told to install an addon where they cannot be opened", async () => {
  const says = async (view: any, props: object) => /Install/.test((await read(view, props)).said);
  const both = [
    [NoSourcesConfiguredModal, { meta }],
    [BpNoSourcesDialog, { title: "Dune" }],
  ] as const;
  for (const [view, props] of both) {
    assert.equal(await says(view, props), true);
    await as({ kid: {} }, async () => assert.equal(await says(view, props), false));
    await as({ locked: true }, async () => assert.equal(await says(view, props), false));
  }
  await as({ tv: true }, async () => assert.equal(await says(...both[1]), false));
});

test("nor for an anime that no addon has", async () => {
  const anime = { meta: { ...meta, id: "kitsu:1" } };
  const says = async (more: object) => (await read(PickerEmptyLadder, ladder(more))).said;
  assert.match(await says(anime), /Make sure one is installed/);
  assert.doesNotMatch(await says({ ...anime, onBrowseAddons: null }), /installed/);
});

test("with a stream addon nothing says that none is installed and more can be found", async () => {
  opened = [];
  const { said } = await read(PickerEmptyLadder, ladder(), BROWSE);
  assert.ok(!said.includes(NONE), said);
  assert.deepEqual(opened, ["addons"]);
});

test("the picker does not call an addon missing while one is unanswered or sources were hidden", async () => {
  const hidden = { rawCount: 3 };
  for (const more of [{ silent: ["One"] }, hidden, { ...hidden, debridCount: 0 }])
    for (const missing of [{ noStreamAddon: true }, { addonCount: 0 }]) {
      const { said } = await read(PickerEmptyLadder, ladder({ ...missing, ...more }));
      assert.ok(said.length > 20 && !said.includes(NONE) && !said.includes(UNASKED), said);
    }
});

test("the desktop and Big Picture say the same of a search and lead to the addons when more of them may help", async () => {
  const nothing = { noStreamAddon: true, addonCount: 0 };
  const some = { rawCount: 3, found: 3 };
  for (const [state, headline, words, leads, reasons] of [
    [{}, "No sources found", "No addon has a source for {title}.", true, 2],
    [{ debridCount: 0 }, "No sources found", "No addon has a source for {title}.", true, 3],
    [nothing, "No sources found", NONE, true, 0],
    [{ addonCount: 0 }, "No sources found", UNASKED, true, 0],
    [{ unread: true, addonCount: 0 }, "Could not load sources", "cannot tell whether", false, 0],
    [{ down: ["One"] }, "{name} could not be reached", "cannot tell whether", false, 0],
    [{ down: ["One", "Two"] }, "{n} sources couldn't be reached", "cannot tell", false, 0],
    [{ rawCount: 3 }, "The filters dropped everything", "too tight", false, 0],
    [{ rawCount: 3, down: ["One"] }, "The filters dropped everything", "too tight", false, 0],
    [{ ...some, ...nothing }, "No source starts by itself", "pick one yourself", false, 0],
    [{ ...some, tried: 3 }, "No source played", "none of them played", false, 2],
  ] as const) {
    const given = exhausted.exhaustedWords(t, { title: "Dune", ...outcome(state) });
    assert.equal(given.reasons.length, reasons, headline);
    for (const [view, props] of popups(state)) {
      const { said, points, buttons } = await read(view, props);
      for (const part of [headline, words]) assert.ok(said.includes(part), said);
      assert.deepEqual(points, given.reasons, "each reason is a point of its own");
      assert.equal(said.includes(LIKELY), reasons > 0, said);
      assert.equal(buttons[0] === BROWSE, leads, `${headline}: ${buttons}`);
      assert.equal(buttons.includes(BROWSE), leads, `${headline}: ${buttons}`);
      assert.ok(buttons.some((b) => /source list|Browse sources/.test(b)));
      const isFailure = view === AutoExhaustedModal && headline !== "No source starts by itself";
      assert.equal(buttons.includes("Report a bug"), isFailure, `${headline}: ${buttons}`);
    }
  }
});

test("sources that were found and tried are not called too new to exist", async () => {
  for (const [view, props] of popups({ rawCount: 2, found: 2, tried: 2 }))
    assert.doesNotMatch((await read(view, props)).said, /no source has it yet/);
});

test("whoever has a debrid service is not told that a key is missing", async () => {
  const played = { rawCount: 2, found: 2, tried: 2 };
  for (const state of [{}, played])
    for (const debridCount of [0, 1])
      for (const [view, props] of popups({ ...state, debridCount })) {
        const { said } = await read(view, props);
        assert.equal(said.includes("No debrid key is set up."), debridCount === 0, said);
        if (debridCount === 0) assert.doesNotMatch(said, /expired/, "what is not there cannot");
      }
  for (const [view, props] of popups(played))
    assert.match((await read(view, props)).said, /Your debrid subscription may have expired\./);
});

test("both Big Picture dialogs start on the way to the addons, or on their own way on", async () => {
  const [, [Exhausted, props]] = popups({ noStreamAddon: true });
  const first = async (view: any, given: object) => (await read(view, given)).buttons[0];
  assert.equal(await first(Exhausted, props), BROWSE);
  assert.equal(await first(BpNoSourcesDialog, { title: "Dune" }), BROWSE);
  await as({ kid: {} }, async () => {
    assert.equal(await first(Exhausted, props), "Browse sources");
    assert.equal(await first(BpNoSourcesDialog, { title: "Dune" }), "Back");
  });
});

test("the ways to the addons open them, also out of Big Picture", async () => {
  for (const [view, props] of [
    ...popups({ noStreamAddon: true }),
    [NoSourcesConfiguredModal, { meta }],
  ] as const) {
    opened = [];
    await read(view, props, BROWSE);
    assert.deepEqual(opened, ["addons"]);
  }
  left = [];
  await read(...popups()[1], BROWSE);
  await read(BpNoSourcesDialog, { title: "Dune" }, BROWSE);
  assert.deepEqual(left, ["addons", "addons"]);
});

test("Big Picture, whose own settings have no accounts, leaves for those of the desktop", async () => {
  const LEAVE = "Leave Big Picture and open settings";
  const [popup, dialog] = popups({ unread: true, signInRanOut: true });
  opened = [];
  const { buttons } = await read(...dialog, LEAVE);
  assert.equal(buttons[0], LEAVE);
  await read(BpNoSourcesDialog, { title: "Dune" }, LEAVE);
  assert.deepEqual(opened, ["settings: account nuvio", "settings: streaming"]);
  assert.ok(!(await read(...popup)).buttons.includes(LEAVE));
  await as({ kid: {} }, async () => {
    const { buttons } = await read(...dialog);
    assert.deepEqual(buttons, ["Browse sources", "Back"]);
  });
  await as({ tv: true }, async () => {
    assert.deepEqual((await read(...dialog)).buttons, ["Browse sources", "Back"]);
    const nothing = await read(BpNoSourcesDialog, { title: "Dune" });
    assert.deepEqual(nothing.buttons, ["Back"], "a TV has no other settings");
  });
});

test("nothing leads to the addons where they cannot be opened", async () => {
  const dialogs = [popups()[1], [BpNoSourcesDialog, { title: "Dune" }]] as const;
  const modal = [NoSourcesConfiguredModal, { meta }] as const;
  const leads = async (views: readonly (readonly [any, object])[]) => {
    for (const [view, props] of views)
      if ((await read(view, props)).buttons.includes(BROWSE)) return true;
    return false;
  };
  await as({ tv: true }, async () => assert.equal(await leads(dialogs), false));
  await as({ kid: {} }, async () => assert.equal(await leads([...dialogs, modal]), false));
  await as({ locked: true }, async () => assert.equal(await leads([...dialogs, modal]), false));
  await as({ locked: true, hidden: false }, async () => assert.equal(await leads([modal]), true));
  const { said, buttons } = await read(AutoExhaustedModal, {
    meta,
    outcome: outcome({ noStreamAddon: true }),
    onBrowseAddons: null,
  });
  assert.ok(said.includes(NONE));
  assert.equal(buttons[0], "Open the source list");
  for (const more of [{}, { noStreamAddon: true }, { addonCount: 0 }]) {
    const props = ladder({ ...more, onBrowseAddons: null });
    assert.deepEqual((await read(PickerEmptyLadder, props)).buttons, []);
  }
});

test("the player says why an episode has no sources and asks again, also for the addons", async () => {
  const episode = { season: 1, episode: 2 };
  const props = { meta, episode };
  const down = { ...NOTHING_CAME, addonErrors: [{ name: "One" }] };
  for (const [search, lists, words, again] of [
    [{ result: NOTHING_CAME }, {}, "No addon has a source for {title}.", false],
    [{ result: NOTHING_CAME }, { noStreamAddon: true }, NONE, false],
    [{ result: down }, {}, "{name} could not be reached", true],
    [{ result: null }, {}, "Could not load sources", true],
    [{ result: NOTHING_CAME }, { unreadAddons: true }, "Could not load sources", true],
  ] as const) {
    const done: string[] = [];
    const refresh = () => done.push("sources");
    const readAgain = () => done.push("lists");
    const view = episodeSources({ ...search, refresh }, { ...lists, readAgain });
    const { said, buttons } = await read(view, props, again ? "Try again" : undefined);
    assert.ok(said.includes(words), said);
    assert.equal(buttons.includes("Try again"), again, words);
    if (again) assert.deepEqual(done, "unreadAddons" in lists ? ["lists", "sources"] : ["sources"]);
  }
  const looks = await read(
    episodeSources({ loading: true, pipelineDone: false, result: null }),
    props,
  );
  assert.match(looks.said, /Searching sources/);
  assert.doesNotMatch(looks.said, /Could not load/);
});

test("the player gives the likely reasons and names the episode", async () => {
  named = "";
  const view = episodeSources({ result: NOTHING_CAME });
  const { points } = await read(view, { meta, episode: { season: 1, episode: 2 } });
  assert.equal(points.length, 2);
  assert.equal(named, "Dune S1E02");
  const episode = { season: 1, episode: 2 };
  const without = episodeSources({ result: NOTHING_CAME }, {}, []);
  const { points: more } = await read(without, { meta, episode });
  assert.equal(more.at(-1), "No debrid key is set up.");
  const nobody = { result: NOTHING_CAME, addonQuorum: { queriedAddonIds: [] } };
  const { said } = await read(episodeSources(nobody), { meta, episode });
  assert.ok(said.includes(UNASKED), said);
});

test("the player finds a way past its filters, for the one episode", async () => {
  type Asked = { strictMode: boolean; filterDisabled: boolean };
  let last: Asked = null!;
  const view = episodeSources((asked) => {
    last = asked as Asked;
    return { result: ALL_HIDDEN };
  });
  const filters = () => [last.strictMode, last.filterDisabled];
  const open = (episode: number, season = 1) =>
    createElement(view, { meta, episode: { season, episode } } as never);
  await withDomPage(async (page) => {
    const wider = () =>
      [...page.document.querySelectorAll("button")].find((b) => b.textContent === WIDER);
    await page.render(open(2));
    assert.deepEqual(filters(), [true, false]);
    await page.act(() => wider()!.click());
    assert.deepEqual(filters(), [false, true]);
    assert.equal(wider() === undefined, true, "there is nothing wider");
    await page.render(open(2, 2));
    assert.deepEqual(filters(), [true, false], "the same number in another season");
    await page.render(open(3));
    assert.deepEqual(filters(), [true, false]);
    assert.equal(wider() === undefined, false);
  });
});

test("the player's switcher says why its search found nothing", async () => {
  let cached: object | null = null;
  let isWidest = false;
  let listed: string[] = [];
  const says = async (found: object | null, refreshing = false, press = "Refresh sources") => {
    const asked: string[] = [];
    const { StreamSwitcher } = evaluateModule(
      "src/components/player/stream-switcher.tsx",
      quietImports({
        "@/lib/auth": { useAuth: () => ({}), resolveEffectiveStremioAuthKey: () => null },
        "@/lib/addon-store": { fetchInstalledAddons: async () => [] },
        "@/lib/i18n": { useT: () => t },
        "@/lib/picker-cache": {
          peekPickerCache: () => cached,
          subscribePickerCache: () => () => {},
        },
        "@/lib/player/audio-language": { expandOriginalAudioLang: () => [] },
        "@/lib/settings": { useSettings: () => ({ settings: { customStreamFilters: [] } }) },
        "@/lib/streams/mode": { filterStreamsByMode: (all: unknown[]) => all },
        "@/lib/streams/plugins": { runnableStreamPlugins: () => [] },
        "@/lib/streams/source-sort": { sortStreams: (all: unknown[]) => all },
        "@/components/addon-logo": {
          addonLogoMap: (all: { manifest: { id: string } }[]) => {
            listed = all.map((a) => a.manifest.id);
            return new Map();
          },
        },
        // Nobody is signed in, but there is an account.
        "@/lib/nuvio/nuvio-client": {
          isNuvioProviderActive: () => true,
          isNuvioSignedIn: () => false,
        },
        "@/lib/nuvio/nuvio-sync": {
          fetchNuvioAddons: async () => [{ manifest: { id: "of Nuvio", name: "One" } }],
        },
        "@/views/play-picker/exhausted-words": exhausted,
        "@/views/play-picker/picker-utils": {
          buildAddonOptions: () => [],
          addonInstanceKey: () => "",
        },
        "@/views/play-picker/stream-facets": {
          FACET_DIMS: [],
          facetOptions: () => [],
          matchesFacets: () => true,
        },
        "./nothing-found": nothingFound,
        "./stream-switcher/switcher-row": {
          SwitcherRow: () => "a source",
          isCurrentStream: () => false,
          streamKey: () => "",
        },
        "./stream-switcher/quality": { QUALITY_ORDER: [], qualityKey: () => "" },
        "./stream-switcher/use-switcher-refresh": {
          useSwitcherRefresh: () => ({
            refreshing,
            refresh: () => asked.push("Refresh sources"),
            showAll: isWidest ? null : () => asked.push(WIDER),
            outcome: found,
          }),
        },
      }),
    );
    const episode = { season: 1, episode: 2 };
    const props = { open: true, meta, episode, debridSlugs: [], currentUrl: "" };
    const { said, buttons } = await read(StreamSwitcher, props, refreshing ? undefined : press);
    assert.deepEqual(asked, refreshing || !press ? [] : [press]);
    assert.equal(buttons.includes(WIDER), press === WIDER);
    return said;
  };
  assert.match(await says(null), /No sources loaded for this title yet\./);
  assert.deepEqual(listed, ["of Nuvio"], "it knows the names of Nuvio's addons without a sign-in");
  assert.match(await says(outcome({ unread: true }), true), /Looking for sources…/);
  for (const [state, words] of [
    [{}, "No addon has a source for {title}."],
    [{ debridCount: 0 }, "No debrid key is set up."],
    [{ noStreamAddon: true }, NONE],
    [{ down: ["One"] }, "{name} could not be reached"],
    [{ rawCount: 3 }, "The filters dropped everything"],
    [{ rawCount: 3, inCinemas: true }, "Not out yet"],
  ] as const) {
    named = "";
    const said = await says(outcome(state), false, "rawCount" in state ? WIDER : undefined);
    assert.ok(said.includes(words), said);
    assert.doesNotMatch(said, /No sources(?! found)/, "it is said once");
    if (words.includes("{title}")) assert.equal(named, "Dune S1E02");
  }
  isWidest = true;
  assert.match(await says(outcome({ rawCount: 3 })), /The filters dropped everything/);
  const source = { cached: {}, inLibrary: {}, url: "https://cdn.example/1", addonId: "one" };
  cached = { meta, result: { picker: { all: [source] }, rejected: [] } };
  const still = await says(outcome({ unread: true }), false, "");
  assert.match(still, /\{n\} sources .*a source/, "what was found before stays");
  assert.doesNotMatch(still, /Could not load/);
});

test("the player's switcher knows how its search went and reads unread lists again", async () => {
  type Search = (
    input: object,
    signal: AbortSignal,
    partial: () => void,
    progress: (p: object) => void,
  ) => Promise<object>;
  let search: Search = async () => NOTHING_CAME;
  const lists = { addons: [], noStreamAddon: false, unreadAddons: false };
  const read: string[] = [];
  const { useSwitcherRefresh } = evaluateModule(
    "src/components/player/stream-switcher/use-switcher-refresh.ts",
    quietImports({
      "@/lib/auth": { useAuth: () => ({}) },
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
      "@/lib/debrid/registry": { useDebridClients: () => DEBRIDS, debridAccounts: () => [] },
      "@/lib/picker-cache": {
        buildPickerConfigHash: () => "",
        getPickerCache: () => ({ complete: true }),
        setPickerCache() {},
      },
      "@/lib/streams/pipeline": { runPipeline: ((...given) => search(...given)) as Search },
      "@/views/play-picker/exhausted-words": exhausted,
      "@/views/play-picker/picker-utils": { stampAddonOrder() {} },
      "@/views/play-picker/use-addons": {
        useAddons: () => ({ ...lists, readAgain: () => read.push("lists") }),
      },
      "@/views/play-picker/use-stream-ids": { useStreamIds: () => IDS },
    }),
  );
  let now: { outcome: Record<string, unknown> | null; refresh: () => void } = null!;
  const Switcher = ({ episode }: { episode?: object }) => {
    now = useSwitcherRefresh({ meta, episode, imdbId: null, active: true });
    return null;
  };
  await withDomPage(async (page) => {
    await page.render(createElement(Switcher));
    assert.equal(now.outcome, null, "nothing was looked for yet");
    search = async (_input, _signal, _partial, progress) => {
      progress({ queriedAddonIds: ["one", "two"] });
      return { ...NOTHING_CAME, addonErrors: [{ name: "One" }] };
    };
    await page.act(() => now.refresh());
    const { addonCount, debridCount, down, unread } = now.outcome!;
    assert.deepEqual(
      { addonCount, debridCount, down, unread },
      {
        addonCount: 2,
        debridCount: 1,
        down: ["One"],
        unread: false,
      },
    );
    assert.deepEqual(read, []);
    await page.render(createElement(Switcher, { episode: { season: 1, episode: 3 } }));
    assert.equal(now.outcome, null, "another episode was not searched yet");
    await page.act(() => now.refresh());
    assert.ok(now.outcome);
    await page.render(createElement(Switcher, { episode: { season: 2, episode: 3 } }));
    assert.equal(now.outcome, null, "nor was the same number in another season");
    await page.render(createElement(Switcher));
    lists.unreadAddons = true;
    search = async () => {
      throw new Error("broke off");
    };
    await page.act(() => now.refresh());
    assert.equal(now.outcome!.unread, true);
    await page.act(() => now.refresh());
    assert.deepEqual(read, ["lists"], "it reads them once it knows");
    let fail: (error: Error) => void = () => {};
    search = () => new Promise((_, reject) => (fail = reject));
    await page.act(() => now.refresh());
    search = async () => ({ ...NOTHING_CAME, picker: { all: [{}] } });
    await page.act(() => now.refresh());
    assert.equal(now.outcome, null);
    await page.act(() => fail(new Error("stopped")));
    assert.equal(now.outcome, null, "an earlier search says nothing any more");
  });
});

test("the switcher can search past its filters, for the one episode", async () => {
  const searches: { strictMode: boolean; filterDisabled: boolean }[] = [];
  const settings = { streamFilterLevel: "strict" };
  const lists = { addons: [], noStreamAddon: false, unreadAddons: false };
  const { useSwitcherRefresh } = evaluateModule(
    "src/components/player/stream-switcher/use-switcher-refresh.ts",
    quietImports({
      "@/lib/auth": { useAuth: () => ({}) },
      "@/lib/settings": { useSettings: () => ({ settings }) },
      "@/lib/debrid/registry": { useDebridClients: () => DEBRIDS, debridAccounts: () => [] },
      "@/lib/picker-cache": {
        buildPickerConfigHash: ({ filterMode }: { filterMode: string }) => filterMode,
        getPickerCache: () => null,
        setPickerCache() {},
      },
      "@/lib/streams/episode-pipeline-input": {
        buildEpisodePipelineInput: (asked: object) => asked,
      },
      "@/lib/streams/pipeline": {
        runPipeline: async (asked: (typeof searches)[number]) => (searches.push(asked), ALL_HIDDEN),
      },
      "@/views/play-picker/exhausted-words": exhausted,
      "@/views/play-picker/picker-utils": { stampAddonOrder() {} },
      "@/views/play-picker/use-addons": { useAddons: () => lists },
      "@/views/play-picker/use-stream-ids": { useStreamIds: () => IDS },
    }),
  );
  let now: { showAll: (() => void) | null } = null!;
  const Switcher = ({ episode }: { episode: object }) => {
    now = useSwitcherRefresh({ meta, episode, imdbId: null, active: true });
    return null;
  };
  const episodes = [2, 3].map((episode) => ({ season: 1, episode }));
  const filters = () => searches.map((asked) => [asked.strictMode, asked.filterDisabled]);
  await withDomPage(async (page) => {
    await page.render(createElement(Switcher, { episode: episodes[0] }));
    assert.deepEqual(filters(), [[true, false]]);
    await page.act(() => now.showAll!());
    assert.deepEqual(filters(), [
      [true, false],
      [false, true],
    ]);
    assert.equal(now.showAll, null, "there is nothing wider");
    await page.render(createElement(Switcher, { episode: episodes[1] }));
    assert.deepEqual(filters().at(-1), [true, false]);
    assert.notEqual(now.showAll, null);
  });
});

test("the window without any source says each thing once", async () => {
  const { said } = await read(NoSourcesConfiguredModal, { meta });
  assert.equal(said.match(/install a stream addon/gi)?.length, 1);
});

test("the sample row in the badge settings names no stream addon", async () => {
  const { StreamRowPreview } = load("settings/stream-badges-panel/stream-row-preview.tsx", {
    "@/lib/i18n": { useT: () => (key: string) => (keys.add(key), `${key.at(-1)}‹${key}›`) },
    "@/lib/settings": { useSettings: () => ({ settings: { showQualityBadge: false } }) },
    "@/lib/stream-badges": { useMatchedRules: () => [] },
  });
  const { said } = await read(StreamRowPreview, {});
  assert.match(said, /‹[^›]*4K[^›]*›/, "translators see the whole line");
  assert.match(said, /K K‹[^›]*4K›/, "the logo is the first letter of that line");
  assert.match(said, /‹[^›]*size[^›]*seeders[^›]*Addon›/, "and the line below it as one text");
  assertNamesNone(said);
});

test("the help is translated in every language and names no stream addon there either", async () => {
  assert.ok(keys.size > 10, `only ${keys.size} texts were asked for`);
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const { default: words } = await import(`../src/lib/i18n/locales/${code}.ts`);
    for (const key of keys) {
      // A single word can be the same in both languages, a sentence is not.
      const same = words[key] === key && key.endsWith(".");
      assert.ok(words[key] && !same, `${code} has no words for ${key}`);
      assertNamesNone(words[key], code);
    }
  }
});
