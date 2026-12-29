import { act, draw } from "./helpers/picker-dom.tsx";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import ts from "typescript";
import type { Addon } from "@/lib/addons";
import { signedIn } from "./helpers/addon-accounts.ts";

const { DEFAULT } = await import("@/lib/settings/defaults");
const { clearAddonStreamCache, fetchAddonStreams } = await import("@/lib/streams/addons");
const { useAddons } = await import("@/views/play-picker/use-addons");

const PRIVATE = "Home box (nas.my-family.lan)";

const addonAt = (host: string, manifest: object = {}): Addon =>
  ({
    transportUrl: `https://${host}.example/manifest.json`,
    manifest: { id: host, name: PRIVATE, resources: ["stream"], types: ["movie"], ...manifest },
  }) as Addon;

/** The console lines of one test, as a support bundle holds them. */
function logged(t: TestContext) {
  const lines: string[] = [];
  for (const method of ["log", "info", "warn", "error"] as const)
    t.mock.method(console, method, (...said: unknown[]) => void lines.push(said.join(" ")));
  return lines;
}

const search = (addons: Addon[], ids: string[]) =>
  fetchAddonStreams(addons, { type: "movie", ids }, new AbortController().signal);

test("the picker logs its addons by place and kind, not by name", async (t) => {
  const account = signedIn();
  account.list = [addonAt("one"), addonAt("comet")] as typeof account.list;
  const lines = logged(t);
  let found: Addon[] | null = null;
  const Picker = () => {
    found = useAddons("made-up", { ...DEFAULT, pluginsEnabled: false }).addons;
    return null;
  };
  const page = await draw(<Picker />);
  t.after(page.unmount);
  for (let i = 0; i < 600 && !found; i++)
    await act(() => new Promise((next) => setTimeout(next, 5)));
  assert.equal(found!.length, 2);
  assert.ok(lines.some((line) => line.endsWith("final addon list (2): #1 other, #2 comet")));
  assert.doesNotMatch(lines.join("\n"), /Home box|my-family/);
});

test("a search logs which addon it asked, skipped and heard from, not its name", async (t) => {
  clearAddonStreamCache();
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const streams = String(input).includes("tmdb") ? [{ url: "https://cdn.example/1" }] : [];
    return Response.json({ streams });
  });
  const lines = logged(t);
  const both = { idPrefixes: ["tt", "tmdb:"] };
  const addons = [
    addonAt("elsewhere", { idPrefixes: ["zz:"] }),
    addonAt("torrentio", both),
    addonAt("status", { name: `${PRIVATE} AIOStatus` }),
  ];
  const streams = await search(addons, ["tt1", "tmdb:1"]);
  assert.deepEqual(
    lines.filter((line) => line.startsWith("[addons]")),
    [
      "[addons] skipped: #1 other(no-matching-id), #3 aiostatus(status-addon)",
      "[addons] querying 1: #2 torrentio",
      "[addons] #2 torrentio: imdb returned empty, tmdb matched",
      "[addons] #2 torrentio: 1 streams",
    ],
  );
  assert.equal(streams[0].addonName, PRIVATE, "the person still sees the name");
});

test("no reason to skip an addon and no way to ask it brings its name into the log", async (t) => {
  clearAddonStreamCache();
  t.mock.method(globalThis, "fetch", async () => Response.json({ streams: [] }));
  const plugin = (id: string, manifest = {}) => ({
    ...addonAt(id, manifest),
    transportUrl: `harbor-plugin://${id}`,
  });
  const lines = logged(t);
  const addons = [
    plugin("asked"),
    plugin("unasked", { idPrefixes: ["zz:"] }),
    { ...addonAt("local"), transportUrl: "http://127.0.0.1:11470/local-addon/manifest.json" },
    { ...addonAt("old"), transportUrl: "https://stremio.torbox.app/manifest.json" },
    addonAt("channels", { types: ["tv"] }),
    addonAt("two-ids"),
  ];
  const request = { type: "movie", ids: ["kitsu:1", "tt1:0:1"] };
  const pinned = [{ base: "harbor-plugin://asked", id: "tt1" }];
  for (const forced of [undefined, pinned])
    await fetchAddonStreams(
      addons,
      request,
      new AbortController().signal,
      undefined,
      undefined,
      undefined,
      undefined,
      forced,
    );
  const said = lines.join("\n");
  for (const part of [
    "#1 other",
    "#2 other(no-matching-id)",
    "#2 other(other-plugin)",
    "#3 other(stremio-local)",
    "#4 other(retired)",
    "#5 other[kitsu]",
    "#6 other[kitsu], #6 other[imdb]",
  ])
    assert.ok(said.includes(part), `${part} in ${said}`);
  assert.doesNotMatch(said, /Home box|my-family/);
});

test("nor do the lines that only a developer sees", () => {
  const named: string[] = [];
  const files = globSync("src/{lib/{streams,subtitles},views/play-picker}/**/*.{ts,tsx}");
  assert.ok(files.length > 50);
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    const look = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const [called, ...given] = [node.expression, ...node.arguments].map((n) =>
          n.getText(source),
        );
        const isLog = /^(d(log|info|warn)|console\.\w+)$/.test(called);
        if (isLog && /(manifest\??|plugin)\.name|addonName/.test(given.join()))
          named.push(`${file}: ${given[0].slice(0, 80)}`);
      }
      ts.forEachChild(node, look);
    };
    look(source);
  }
  assert.deepEqual(named, []);
});

test("the picker still names an addon that failed", async (t) => {
  clearAddonStreamCache();
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 503 }));
  const lines = logged(t);
  const names: string[] = [];
  await fetchAddonStreams(
    [addonAt("down")],
    { type: "movie", ids: ["tt1"] },
    new AbortController().signal,
    undefined,
    ({ failures }) => names.push(...(failures ?? []).map((f) => f.name)),
  );
  assert.deepEqual([...new Set(names)], [PRIVATE]);
  assert.doesNotMatch(lines.join("\n"), /Home box/);
});
