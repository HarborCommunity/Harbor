import assert from "node:assert/strict";
import test from "node:test";
import type { Meta } from "../src/lib/cinemeta.ts";
import { evaluateModule, withDomPage, type DomPage } from "./helpers/module-dom.ts";

const CAP = 24;
const title = (name: string) => ({ id: `kitsu:${name}`, type: "series", name }) as Meta;
const titles = (kind: string, count: number) =>
  Array.from({ length: count }, (_, i) => title(`${kind}${i}`));
const names = (metas: Meta[]) => metas.map((m) => m.name).join(" ");

type Shelf = {
  page: DomPage;
  /** The names in the row. */
  row: () => string;
  /** Ranks again, and this is what it finds. */
  rank: (found: Meta[]) => Promise<void>;
  show: (props: { active?: boolean; genres?: number[]; recs?: Meta[] }) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  watch: (id: string) => Promise<void>;
  vote: (id: string) => Promise<void>;
  switchProfile: (id: string) => Promise<void>;
  leaveApp: () => Promise<void>;
  recorded: string[][];
};

async function shelf(run: (it: Shelf) => Promise<void>) {
  await withDomPage(async (page) => {
    const previous = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      value: page.window.localStorage,
      configurable: true,
      writable: true,
    });
    let found: Meta[] = [];
    let ranked = false;
    let profile = "one";
    let props = { active: true, genres: [] as number[], recs: [] as Meta[] };
    let picks: Meta[] = [];
    const watched = new Set<string>();
    const voted = new Set<string>();
    const recorded: string[][] = [];
    const onPlayback = new Set<() => void>();
    const onPrefs = new Set<() => void>();
    const listen = (set: Set<() => void>) => (listener: () => void) => {
      set.add(listener);
      return () => set.delete(listener);
    };
    const none = async () => [];
    const { useAnimeTopPicks } = evaluateModule("src/lib/use-anime-top-picks.ts", {
      "@/lib/active-profile-id": { activeScopedProfileId: () => profile },
      "@/lib/addons-store/adult-filter": {
        adultContentHidden: () => true,
        isAdultAnime: (m: Meta) => m.name.startsWith("adult"),
      },
      "@/lib/discover/store": { subscribe: () => () => {} },
      "@/lib/feed/preferences": {
        getDownvotedIds: () => voted,
        getUpvotedIds: () => new Set(),
        subscribePrefs: listen(onPrefs),
      },
      "@/lib/playback-history": {
        recentlyPlayed: () => ({ ids: watched, titles: new Set() }),
        subscribePlayback: listen(onPlayback),
        watchTitleKey: (name: string) => name,
      },
      "@/lib/providers/jikan": {
        animeFranchiseKey: (name: string) => name,
        jikanByGenre: none,
        jikanNewReleases: none,
        jikanTopAiring: async () => found,
        jikanTopAnime: none,
        jikanTopPopular: none,
        stripFranchiseSuffix: (name: string) => name,
      },
      "@/lib/providers/kitsu": { kitsuRelated: none, parseKitsuId: () => null },
      "@/lib/use-watch-history-recs": { malIdForItem: async () => null },
      "@/lib/anime-top-picks-utils": {
        animeSeedGenres: (genres: number[]) => genres,
        buildExclusion: () => ({ skip: (m: Meta) => voted.has(m.id) || watched.has(m.id) }),
        dayIndex: () => 1,
        finishedFranchises: () => ({ seeds: [], franchises: new Set() }),
        pageFor: () => 1,
        rankPicks: (all: Map<string, { meta: Meta }>, _seed: number, limit: number) =>
          [...all.values()].map((entry) => entry.meta).slice(0, limit),
        recordShownPicks: (keys: string[]) => recorded.push(keys),
        scorePick: () => 1,
      },
    });
    function Row() {
      picks = useAnimeTopPicks({
        libItems: [],
        continueWatching: [],
        heroMetas: [],
        watchHistoryRecs: props.recs,
        favoriteGenres: props.genres,
        active: props.active,
      });
      return null;
    }
    const wait = (ms: number) => page.act(() => new Promise((done) => setTimeout(done, ms)));
    const draw = async () => {
      await page.render(<Row />);
      await wait(20);
    };
    const tell = async (set: Set<() => void>) => {
      await page.act(() => set.forEach((listener) => listener()));
      // A change of taste starts a ranking a little later.
      await wait(650);
    };
    try {
      await run({
        page,
        row: () => names(picks),
        rank: async (next) => {
          found = next;
          if (!ranked) {
            ranked = true;
            return draw();
          }
          await tell(onPlayback);
        },
        show: async (next) => {
          props = { ...props, ...next };
          await draw();
        },
        wait,
        watch: (id) => {
          watched.add(id);
          return tell(onPlayback);
        },
        vote: (id) => {
          voted.add(id);
          return tell(onPrefs);
        },
        switchProfile: (id) => {
          profile = id;
          return draw();
        },
        leaveApp: () => page.render(<i />),
        recorded,
      });
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        value: previous,
        configurable: true,
        writable: true,
      });
    }
  });
}

test("the picks in front of the reader stay when a fresh ranking comes", () =>
  shelf(async ({ row, rank, show, wait }) => {
    const first = titles("first", CAP);
    const second = titles("second", CAP);
    await rank(first);
    assert.equal(row(), names(first));
    await rank(second);
    assert.equal(row(), names(first));
    await show({ active: false });
    // The page may still be fading away.
    await wait(500);
    assert.equal(row(), names(first));
    await wait(2000);
    assert.equal(row(), names(second));
    await show({ active: true });
    assert.equal(row(), names(second));
  }));

test("a quick look elsewhere changes nothing", () =>
  shelf(async ({ row, rank, show, wait }) => {
    const first = titles("first", CAP);
    await rank(first);
    await rank(titles("second", CAP));
    await show({ active: false });
    await wait(200);
    await show({ active: true });
    await wait(2300);
    assert.equal(row(), names(first));
  }));

test("a ranking that ends while the page is away is shown on the way back", () =>
  shelf(async ({ row, rank, show, wait }) => {
    await rank(titles("first", CAP));
    await show({ active: false });
    await rank(titles("second", CAP));
    await wait(2300);
    assert.match(row(), /^second0 /);
  }));

test("a watched or a voted title leaves at once and its place is filled at the end", () =>
  shelf(async ({ row, rank, watch, vote, recorded }) => {
    await rank(titles("first", CAP + 2));
    await watch("kitsu:first3");
    await vote("kitsu:first5");
    const expected = names(
      titles("first", CAP + 2).filter((m) => m.name !== "first3" && m.name !== "first5"),
    );
    assert.equal(row(), expected);
    assert.deepEqual(recorded.at(-1), ["first25"], "the others were there already");
  }));

test("other favourite genres and another profile show their picks at once", () =>
  shelf(async ({ row, rank, show, switchProfile }) => {
    await rank(titles("first", CAP));
    const second = titles("second", CAP);
    await rank(second);
    await show({ genres: [1] });
    assert.equal(row(), names(second));
    await rank(titles("third", CAP));
    assert.equal(row(), names(second));
    await switchProfile("two");
    assert.match(row(), /^third0 /);
  }));

test("the next visit starts with the fresh ranking, and with nothing hidden or of another profile", () =>
  shelf(async ({ row, rank, show, leaveApp, switchProfile }) => {
    await rank(titles("first", CAP));
    await rank([title("adult"), ...titles("second", CAP)]);
    await leaveApp();
    await show({});
    assert.match(row(), /^second0 /);
    await leaveApp();
    await rank([]);
    await switchProfile("two");
    assert.equal(row(), "");
  }));

test("picks made before the own library is there give way to the right ones", () =>
  shelf(async ({ row, rank, show, switchProfile }) => {
    await rank(titles("anyone", CAP));
    await show({ recs: titles("mine", 2) });
    assert.match(row(), /^mine0 mine1 anyone0 /);
    // The library of the last profile is still there for a moment.
    await switchProfile("two");
    await show({ recs: titles("theirs", 2) });
    assert.match(row(), /^theirs0 theirs1 anyone0 /);
  }));

test("later on, new recommendations wait like any other ranking", (t) =>
  shelf(async ({ row, rank, show, switchProfile }) => {
    const first = titles("first", CAP);
    await rank(first);
    const now = performance.now();
    t.mock.method(performance, "now", () => now + 20_000);
    await show({ recs: titles("mine", 2) });
    assert.equal(row(), names(first));
    // Another profile has its own time to settle.
    await switchProfile("two");
    await show({ recs: titles("theirs", 2) });
    assert.match(row(), /^theirs0 theirs1 /);
  }));

test("what the last visit left stays when the library arrives", () =>
  shelf(async ({ row, rank, show, leaveApp }) => {
    const first = titles("first", CAP);
    await rank(first);
    await leaveApp();
    await show({});
    await show({ recs: titles("mine", 2) });
    assert.equal(row(), names(first));
  }));

test("another profile never sees the picks of the last one, not even without internet", () =>
  shelf(async ({ row, rank, switchProfile }) => {
    await rank(titles("first", CAP));
    await rank([]);
    await switchProfile("two");
    assert.equal(row(), "");
  }));

test("nothing found, such as without internet, takes nothing away", () =>
  shelf(async ({ row, rank, show, wait, leaveApp }) => {
    const first = titles("first", CAP);
    await rank(first);
    await show({ active: false });
    await rank([]);
    await wait(2300);
    assert.equal(row(), names(first));
    await leaveApp();
    await show({ active: true });
    assert.equal(row(), names(first));
  }));

test("only picks that were in the row count as shown", () =>
  shelf(async ({ rank, show, wait, recorded }) => {
    await rank(titles("first", CAP));
    await rank(titles("second", CAP));
    assert.ok(!recorded.flat().includes("second0"));
    assert.ok(recorded.flat().includes("first0"));
    await show({ active: false });
    await wait(2300);
    assert.ok(recorded.flat().includes("second0"));
  }));
