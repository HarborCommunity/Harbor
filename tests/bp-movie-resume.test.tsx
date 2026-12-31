import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { cwProfileScope } from "@/lib/cw-profile";
import { readResumeEntry, saveResumeBatch } from "@/lib/resume";
import { updateMovieResumeMark } from "@/lib/player/movie-resume";
import { takeStremioPlace } from "@/lib/stremio-places";
import * as marks from "@/views/big-picture/detail/bp-resume-mark";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import { evaluateModule, quietImports } from "./helpers/module-dom.ts";

const movie = { id: "tt1", type: "movie", name: "Film", runtime: "120 min" };
const duration = 7_200_000;
const saved = (timeOffset: number, length = duration) => ({
  _id: movie.id,
  _mtime: new Date(10_000).toISOString(),
  type: "movie",
  state: { timeOffset, duration: length, flaggedWatched: 1 },
});
const settings = { resumePlayback: true, animeWatchedThreshold: 80 };
test.beforeEach(() => {
  localStorage.clear();
  settings.resumePlayback = true;
});
type Button = { playLabel: string; progress: number };
let button: Button;
const { BpDetailHero } = evaluateModule(
  "src/views/big-picture/detail/bp-detail-hero.tsx",
  quietImports({
    "@/lib/settings": { useSettings: () => ({ settings }) },
    "../bp-i18n": { useBpT: () => (key: string) => key },
    "../bp-detail-actions": { BpDetailActions: (props: Button) => void (button = props) },
    "../bp-spotlight": { bpFacts: () => [] },
    "../use-bp-card-badges": { useBpCardBadges: () => ({ badges: [] }) },
    "./bp-synopsis": { useBpSynopsis: () => ({}), BpSynopsis: () => null },
    "./bp-resume-mark": marks,
  }),
);

function detail(cwEntry: object | null, meta = movie, mark: object = {}) {
  renderToStaticMarkup(<BpDetailHero meta={meta} cwEntry={cwEntry} mark={mark} />);
  return button;
}

test("TV movie details offer resume from just after five seconds up to the threshold", () => {
  assert.equal(detail(null).playLabel, "Play");
  assert.equal(detail(saved(5_000)).playLabel, "Play");
  assert.equal(detail(saved(5_001)).playLabel, "Resume");
  assert.equal(detail(saved(duration * 0.87)).playLabel, "Resume");
  assert.equal(detail(saved(duration * 0.87)).progress, 0.87);
});

test("TV movie details recognize completed films with a runtime or a watched reset", () => {
  assert.equal(detail(saved(duration * 0.9)).playLabel, "Watch again");
  assert.equal(detail(saved(duration * 0.9)).progress, 0);
  assert.equal(detail(saved(duration, 0)).playLabel, "Watch again");
  assert.equal(detail(saved(0)).playLabel, "Watch again");
  assert.equal(detail({ ...saved(duration * 0.8), isAnime: true }).playLabel, "Watch again");
});

test("a newer local pause uses the account length before the shorter catalogue runtime", () => {
  const meta = { ...movie, runtime: "179 min" };
  saveResumeBatch([{ id: movie.id, ms: 170 * 60_000, t: 20_000 }]);
  assert.equal(detail(saved(60_000, 228 * 60_000), meta).playLabel, "Resume");
  saveResumeBatch([{ id: movie.id, ms: 200 * 60_000, t: 21_000 }]);
  assert.equal(detail(null, meta).playLabel, "Resume");
});

test("the TV detail page and its stream picker receive the movie runtime when the card lacks it", () => {
  const { useBpDetail } = evaluateModule(
    "src/views/big-picture/use-bp-detail.ts",
    quietImports({
      "@/lib/auth": { useAuth: () => ({}) },
      "@/lib/settings": { useSettings: () => ({ settings }) },
      "@/hooks/use-metadata-source-values": { useMetadataSourceValues: () => ({}) },
      "./bp-logic": { parseBpMetaId: () => movie },
      "./bp-focus-meta": { readBpMeta: () => ({ ...movie, runtime: undefined }) },
      "./use-bp-enrich": { useBpEnrichment: () => ({ peek: () => ({ runtime: movie.runtime }) }) },
    }),
  );
  function Film() {
    const { meta } = useBpDetail("movie:tt1");
    return <BpDetailHero meta={meta} cwEntry={saved(duration, 0)} mark={{}} />;
  }
  renderToStaticMarkup(<Film />);
  assert.equal(button.playLabel, "Watch again");
});

test("a disabled TV resume setting hides the movie progress bar too", () => {
  settings.resumePlayback = false;
  assert.equal(detail(saved(80_000)).playLabel, "Play");
  assert.equal(detail(saved(80_000)).progress, 0);
});

test("a TV series still names the episode, even at the movie threshold", () => {
  const series = { ...movie, type: "series" };
  const mark = { resumed: true, ep: { season: 2, episode: 4 } };
  assert.equal(detail(saved(duration), series, mark).playLabel, "Resume S{s}:E{e}");
});

test("the TV button follows a newer rewatch even if Continue Watching dropped the film", () => {
  saveResumeBatch([{ id: movie.id, ms: duration / 2, pct: 0.5, t: 20_000 }]);
  assert.equal(detail(null).playLabel, "Resume");
  assert.equal(detail(saved(duration)).playLabel, "Resume");
  assert.equal(detail(saved(duration)).progress, 0.5);
});

test("a watched mark without a saved position offers a replay", () => {
  const item = saved(0);
  assert.equal(
    detail({ ...item, state: { ...item.state, flaggedWatched: 0, timesWatched: 1 } }).playLabel,
    "Watch again",
  );
});

function usePrivateProfile() {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: "other",
      profiles: [
        { id: "main", isPrimary: true },
        { id: "other", shareStremioWith: "main" },
      ],
    }),
  );
  localStorage.setItem("harbor.settings.shared", JSON.stringify({ cwPerProfile: true }));
}

test("a private TV profile only shows movie progress from its own sources", () => {
  usePrivateProfile();
  assert.equal(detail(saved(duration)).playLabel, "Play");
  assert.equal(detail({ ...saved(duration / 2), local: true }).playLabel, "Resume");
  localStorage.setItem("harbor.account-provider", "nuvio");
  assert.equal(detail({ ...saved(duration / 2), external: "nuvio" }).playLabel, "Resume");
});

test("unwatching a private profile's movie leaves the shared completion intact", () => {
  usePrivateProfile();
  const entry = { ms: 0, pct: 1, t: 10_000 };
  localStorage.setItem("harbor.resume.private.v1.other", JSON.stringify({ [movie.id]: entry }));
  saveResumeBatch([{ id: movie.id, ...entry }], "main");
  assert.equal(detail(null).playLabel, "Watch again");
  updateMovieResumeMark(movie, null, false);
  assert.equal(detail(null).playLabel, "Play");
  localStorage.setItem("harbor.settings.shared", JSON.stringify({ cwPerProfile: false }));
  assert.deepEqual(readResumeEntry(movie.id, undefined, undefined, "main"), entry);
});

test("TV movies warm the player's lookup and drop the account result when switching to private", async () => {
  const item = saved(duration);
  const lookups: string[] = [];
  const hook = hookHarness(
    "src/views/big-picture/use-bp-library-item.ts",
    "useBpLibraryItem",
    quietImports({
      "@/lib/auth": { useAuth: () => ({ authKey: "account" }) },
      "@/lib/cw-profile": { cwProfileScope },
      "@/lib/stremio-places": { takeStremioPlace },
      "@/lib/local-cw": { listLocalCwMerged: () => [], localCwVersion: () => 1 },
      "@/lib/player/resume-start": {
        resumeLibraryGetOne: async (_: string, id: string) => {
          lookups.push(id);
          return item;
        },
      },
    }),
  );
  const open = () => hook.render(movie.id, null, movie.type);
  open();
  await flushPromises();
  assert.equal(open(), item);
  assert.equal(detail(item).playLabel, "Watch again");
  updateMovieResumeMark(movie, null, false);
  assert.equal(detail(item).playLabel, "Play");
  usePrivateProfile();
  assert.equal(open(), null);
  await flushPromises();
  assert.deepEqual(lookups, [movie.id]);
  hook.unmount();
});
