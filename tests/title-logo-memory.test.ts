import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import * as look from "../src/lib/logo-look.ts";

const KEY = "harbor:logo-looks";
const W = 10;
const H = 4;
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

type Known = { src: string; look: look.LogoLook | null } | undefined;
type Memory = {
  peekLogo: (src: string, onDark?: boolean) => Known;
  settleLogo: (src: string, onDark?: boolean) => Promise<NonNullable<Known>>;
  noteOtherLogos: (src: string, others: string[]) => void;
};

function open(
  pictures: Record<string, number[]>,
  {
    pinned = [],
    disk = new Map<string, string>(),
    slow = {},
  }: {
    pinned?: string[];
    disk?: Map<string, string>;
    slow?: Record<string, Promise<void>>;
  } = {},
) {
  const read: string[] = [];
  const atOnce = { now: 0, most: 0 };
  const g = globalThis as Record<string, unknown>;
  g.localStorage = {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => void disk.set(key, value),
    removeItem: (key: string) => void disk.delete(key),
    key: (at: number) => [...disk.keys()][at] ?? null,
    get length() {
      return disk.size;
    },
  };
  const memory = evaluateModule("src/lib/logo-look-memory.ts", {
    "@/lib/logo-look": look,
    "@/lib/title-logo": { isPinnedLogo: (src: string) => pinned.includes(src) },
    "@/lib/logo-pixels": {
      logoBytes: async (src: string) => {
        read.push(src);
        await slow[src];
        return src;
      },
      readLogoPixels: async (src: string) => {
        atOnce.most = Math.max(atOnce.most, ++atOnce.now);
        await Promise.resolve();
        atOnce.now--;
        const color = pictures[src];
        if (!color) return null;
        const data = new Uint8ClampedArray(W * H * 4);
        for (let i = 0; i < W * H; i++) data.set([...color, 255], i * 4);
        return { data, width: W, height: H, natural: { width: 800, height: 320 } };
      },
    },
  }) as Memory;
  return { memory, read, disk, atOnce };
}

test("a logo is measured once, also when two pages ask at the same time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { memory, read } = open({ a: WHITE });
  assert.equal(memory.peekLogo("a"), undefined);
  const [first, second] = await Promise.all([memory.settleLogo("a"), memory.settleLogo("a")]);
  assert.deepEqual(first, second);
  assert.equal(first.src, "a");
  assert.equal(first.look?.width, 800);
  assert.deepEqual(memory.peekLogo("a"), first);
  await memory.settleLogo("a");
  assert.deepEqual(read, ["a"]);
});

test("the measure is still known at the next start", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { memory, disk } = open({ a: BLACK });
  const { look: measured } = await memory.settleLogo("a");
  t.mock.timers.tick(5000);
  const next = open({}, { disk });
  assert.deepEqual(next.memory.peekLogo("a"), { src: "a", look: measured });
  assert.equal(measured?.repair, "white");
  assert.deepEqual(next.read, []);
});

test("a logo that cannot be measured is not asked for again, but gets a new chance at the next start", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { memory, read, disk } = open({});
  assert.deepEqual(await memory.settleLogo("gone"), { src: "gone", look: null });
  await memory.settleLogo("gone");
  assert.deepEqual(read, ["gone"]);
  t.mock.timers.tick(5000);
  assert.equal(open({}, { disk }).memory.peekLogo("gone"), undefined);
});

test("what is kept on disk has a limit, and the oldest go first", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pictures = Object.fromEntries(Array.from({ length: 810 }, (_, i) => [`logo-${i}`, WHITE]));
  const { memory, disk } = open(pictures);
  for (const src of Object.keys(pictures)) await memory.settleLogo(src);
  t.mock.timers.tick(5000);
  const next = open({}, { disk }).memory;
  assert.equal(next.peekLogo("logo-0"), undefined);
  assert.ok(next.peekLogo("logo-809"));
  assert.ok((disk.get(KEY)?.length ?? 0) < 100_000);
});

test("a picture written out in its own address stays out of the disk", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const src = "data:image/png;base64,AAAA";
  const { memory, disk } = open({ [src]: WHITE });
  await memory.settleLogo(src);
  t.mock.timers.tick(5000);
  assert.ok(!disk.get(KEY)?.includes("data:"));
});

test("broken notes on disk are thrown away", async () => {
  for (const kept of ["{", "[]", '{"a":"b","c":[1,2]}']) {
    const { memory } = open({ a: WHITE }, { disk: new Map([[KEY, kept]]) });
    assert.equal(memory.peekLogo("a"), undefined);
    assert.equal(memory.peekLogo("c"), undefined);
  }
});

test("a logo that cannot be read gives way to the next one that can", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { memory, read } = open({ dark: BLACK, darker: BLACK, light: WHITE, never: WHITE });
  memory.noteOtherLogos("dark", ["darker", "light", "never"]);
  assert.equal((await memory.settleLogo("dark")).src, "light");
  assert.equal(memory.peekLogo("dark")?.src, "light");
  assert.deepEqual(read, ["dark", "darker", "light"]);
});

test("a logo that can be read stays, and one without a better one is repaired", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { memory } = open({ good: WHITE, other: WHITE, dark: BLACK, darker: BLACK });
  memory.noteOtherLogos("good", ["other"]);
  assert.equal((await memory.settleLogo("good")).src, "good");
  memory.noteOtherLogos("dark", ["darker", "gone"]);
  const settled = await memory.settleLogo("dark");
  assert.equal(settled.src, "dark");
  assert.equal(settled.look?.repair, "white");
});

test("a logo someone chose for the title is never swapped", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { memory } = open({ dark: BLACK, light: WHITE }, { pinned: ["dark"] });
  memory.noteOtherLogos("dark", ["light"]);
  assert.equal((await memory.settleLogo("dark")).src, "dark");
});

test("on a light ground a dark logo is neither swapped nor repaired", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { memory } = open({ dark: BLACK, light: WHITE });
  memory.noteOtherLogos("dark", ["light"]);
  const settled = await memory.settleLogo("dark", false);
  assert.equal(settled.src, "dark");
  assert.equal(settled.look?.repair, undefined);
  assert.equal(settled.look?.left, 0);
  assert.equal(memory.peekLogo("dark", false)?.src, "dark");
  assert.equal(
    memory.peekLogo("dark"),
    undefined,
    "on the dark one the next logo is still to be measured",
  );
});

test("a logo that is slow to come does not hold up the others", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let arrive = () => {};
  const slow = { late: new Promise<void>((done) => (arrive = done)) };
  const { memory } = open({ late: WHITE, a: WHITE }, { slow });
  const late = memory.settleLogo("late");
  const winner = await Promise.race([
    memory.settleLogo("a").then(() => "measured"),
    new Promise((done) => setImmediate(() => done("still waiting"))),
  ]);
  assert.equal(winner, "measured");
  arrive();
  assert.ok((await late).look);
});

test("a full storage takes what is known of logos before it refuses something else", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { memory, disk } = open({ a: WHITE });
  await memory.settleLogo("a");
  t.mock.timers.tick(2000);
  assert.ok(disk.has(KEY));
  disk.set("harbor.profiles.v1", "{}");
  const { freeStorageSpace } = await import("../src/lib/storage-recovery.ts");
  freeStorageSpace();
  assert.deepEqual([...disk.keys()], ["harbor.profiles.v1"]);
});

test("logos that come together are measured one after the other", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { memory, atOnce } = open({ a: WHITE, b: WHITE, c: WHITE });
  await Promise.all(["a", "b", "c"].map((src) => memory.settleLogo(src)));
  assert.equal(atOnce.most, 1);
});
