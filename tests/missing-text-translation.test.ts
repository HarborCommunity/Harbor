import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});

const { STORAGE_KEY } = await import("../src/lib/settings/defaults.ts");
const { setTmdbLanguage } = await import("../src/lib/providers/tmdb/tmdb-client.ts");
const { aiPickTmdbTitle, aiTranslateOverview, aiTranslateTitle, aiTranslateTitles } =
  await import("../src/lib/metadata-ai-translation.ts");
const { tmdbLiteMeta, tmdbMetadataOverview } =
  await import("../src/lib/providers/tmdb/tmdb-lite.ts");
const { tmdbDetails, tmdbSeasonEpisodes } =
  await import("../src/lib/providers/tmdb/tmdb-details.ts");

const asked: string[] = [];
let slow: Promise<void> | null = null;
let answer = () => {};
let down = false;
let requests = 0;
/** What TMDB answers, by path and then by language. */
const tmdb: Record<string, Record<string, unknown>> = {};
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input));
  if (url.hostname === "api.themoviedb.org") {
    const record = tmdb[url.pathname.slice("/3".length)]?.[url.searchParams.get("language") ?? ""];
    return record ? Response.json(record) : new Response("", { status: 404 });
  }
  const texts = url.searchParams.getAll("q");
  requests += 1;
  asked.push(...texts);
  if (slow) await slow;
  if (down) return new Response("", { status: 403 });
  return Response.json(texts.map((text) => [`ترجمة ${text}`, "en"]));
}) as typeof fetch;

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** What `work` gives a page after one wait for a translator that only answers on `answer()`. */
async function afterOneWait<T>(work: () => Promise<T>): Promise<T> {
  slow = new Promise((resolve) => (answer = resolve));
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const running = work();
    for (let i = 0; i < 20; i += 1) await flush();
    mock.timers.tick(20);
    for (let i = 0; i < 20; i += 1) await flush();
    mock.timers.tick(1500);
    for (let i = 0; i < 20; i += 1) await flush();
    const done = await Promise.race([running.then(() => true), flush().then(() => false)]);
    assert.ok(done, "one slow translator is waited for once");
    return await running;
  } finally {
    mock.timers.reset();
  }
}

function use(settings: Record<string, unknown>, language = "ar-SA") {
  store.set(STORAGE_KEY, JSON.stringify({ tmdbLanguage: language, ...settings }));
  setTmdbLanguage(language);
}

beforeEach(() => {
  asked.length = 0;
  requests = 0;
  slow = null;
  down = false;
});

test("nothing is sent anywhere until the switch is on", async () => {
  use({});
  assert.deepEqual(await aiTranslateTitles([{ text: "Arrival" }], "ar"), ["Arrival"]);
  use({ translateMissingText: true, translateTitles: false, translateDescriptions: false });
  assert.deepEqual(await aiTranslateTitles([{ text: "Arrival" }]), ["Arrival"]);
  assert.equal(await aiTranslateOverview("A ship lands."), "A ship lands.");
  use({ translateMissingText: true }, "");
  assert.deepEqual(await aiTranslateTitles([{ text: "Arrival" }]), ["Arrival"]);
  assert.deepEqual(asked, []);
});

test("missing titles are translated once and translated text is left alone", async () => {
  use({ translateMissingText: true });
  const titles = [{ text: "Dune" }, { text: "كثيب" }, { text: "Dune" }, { text: undefined }];
  const expected = ["ترجمة Dune", "كثيب", "ترجمة Dune", undefined];
  assert.deepEqual(await aiTranslateTitles(titles, "ar-SA"), expected);
  assert.deepEqual(await aiTranslateTitles(titles, "ar-SA"), expected);
  assert.deepEqual(asked, ["Dune"]);
  const english = { localized: "Heat", original: "Heat", translateTitles: true };
  assert.equal(await aiPickTmdbTitle({ ...english, targetLanguage: "ar" }), "ترجمة Heat");
});

test("a slow translator does not hold a page up, and its answer is kept", async () => {
  use({ translateMissingText: true });
  let release = () => {};
  slow = new Promise((resolve) => (release = resolve));
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const first = aiTranslateTitles([{ text: "Alien" }]);
    mock.timers.tick(20);
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(1500);
    assert.deepEqual(await first, ["Alien"]);
  } finally {
    mock.timers.reset();
  }
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(await aiTranslateTitles([{ text: "Alien" }]), ["ترجمة Alien"]);
  assert.deepEqual(asked, ["Alien"]);
});

test("the titles of a row share one request", async () => {
  use({ translateMissingText: true });
  const titles = Array.from({ length: 20 }, (_, i) => ({ text: `Row ${i}` }));
  const translated = await aiTranslateTitles(titles);
  assert.deepEqual(
    translated,
    titles.map(({ text }) => `ترجمة ${text}`),
  );
  assert.equal(requests, 1);
});

test("text nothing waits for still gets a slow answer", async () => {
  use({ translateMissingText: true });
  slow = new Promise((resolve) => setTimeout(resolve, 1700));
  assert.equal(await aiTranslateTitle("Severance", { patient: true }), "ترجمة Severance");
});

test("English shown because the translator was slow does not stay for the session", async () => {
  use({ translateMissingText: true });
  tmdb["/movie/11"] = { "ar-SA": { id: 11, title: "Ran", original_title: "Ran" } };
  const load = () => tmdbLiteMeta("key", "tmdb:movie:11");
  assert.equal((await afterOneWait(load))?.name, "Ran");
  answer();
  await flush();
  assert.equal((await load())?.name, "ترجمة Ran");
});

const english = (overview: string) => ({
  translations: { translations: [{ iso_639_1: "en", data: { overview } }] },
});

test("an overview TMDB leaves empty is translated from its English one", async () => {
  tmdb["/tv/12"] = {
    "fr-FR": { id: 12, name: "Dark", overview: "", ...english("A boy is lost.") },
  };
  use({ translateMissingText: true }, "fr-FR");
  assert.equal(await tmdbMetadataOverview("key", "tmdb:tv:12"), "ترجمة A boy is lost.");
  // Untranslated English is no answer: the page may have the text from another source.
  use({}, "fr-FR");
  assert.equal(await tmdbMetadataOverview("key", "tmdb:tv:12"), undefined);
});

test("missing episode text is translated for languages in Latin letters too", async () => {
  use({ translateMissingText: true }, "fr-FR");
  const episode = { id: 1, episode_number: 1, season_number: 1 };
  tmdb["/tv/13/season/1"] = {
    "fr-FR": { episodes: [{ ...episode, name: "Le secret", overview: "" }] },
    "en-US": { episodes: [{ ...episode, name: "Secrets", overview: "Jonas returns." }] },
  };
  const [first] = await tmdbSeasonEpisodes("key", 13, 1);
  assert.deepEqual(
    [first.name, first.overview, first.overviewLanguage],
    ["Le secret", "ترجمة Jonas returns.", "fr"],
  );
});

test("a title page waits for all of its translations at once", async () => {
  use({ translateMissingText: true });
  const card = (id: number, title: string) => ({ id, title, original_title: title });
  tmdb["/movie/14"] = {
    "ar-SA": {
      ...card(14, "Tron"),
      overview: "Inside a computer.",
      recommendations: { results: [card(15, "Tron: Legacy")] },
      similar: { results: [card(16, "WarGames")] },
    },
  };
  const detail = await afterOneWait(() =>
    tmdbDetails("key", { id: "tmdb:movie:14", type: "movie", name: "Tron" }),
  );
  assert.equal(detail?.title, "Tron");
  answer();
});

// Last, because the pause it causes outlives it.
test("a translator that keeps failing is left alone for a while", async (t) => {
  use({ translateMissingText: true });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  down = true;
  for (const text of ["Andor", "Loki"]) await aiTranslateTitles([{ text }]);
  down = false;
  const before = requests;
  assert.deepEqual(await aiTranslateTitles([{ text: "Dark" }]), ["Dark"]);
  assert.equal(requests, before);
  now += 61_000;
  assert.deepEqual(await aiTranslateTitles([{ text: "Dark" }]), ["ترجمة Dark"]);
});
