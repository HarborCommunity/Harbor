import { act, draw } from "./helpers/picker-dom.tsx";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import test, { type TestContext } from "node:test";
import ts from "typescript";
import type { Addon } from "@/lib/addons";
import { signedIn } from "./helpers/addon-accounts.ts";
import { evaluateModule, quietImports } from "./helpers/module-dom.ts";

const { addonLogLabel } = await import("@/lib/streams/addon-detect");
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

/** A module as it is, but with the lines that only a development build writes. */
async function withDevLines(file: string, lines: string[], known: Record<string, unknown> = {}) {
  const log = (...said: unknown[]) => void lines.push(said.join(" "));
  const all: Record<string, unknown> = {
    "@/lib/debug": { dlog: log, dinfo: log, dwarn: log },
    ...known,
  };
  const { importedFiles } = ts.preProcessFile(readFileSync(file, "utf8"));
  for (const { fileName } of importedFiles)
    all[fileName] ??= await import(
      fileName.startsWith(".")
        ? posix.join(posix.dirname(file), fileName).replace("src/", "@/")
        : fileName
    );
  return evaluateModule(file, all);
}

test("the picker logs its addons by number and kind, not by name", async (t) => {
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
  const [one, comet] = found!.map(addonLogLabel);
  assert.match(`${one} ${comet}`, /^#\d+ other #\d+ comet$/);
  assert.ok(lines.some((line) => line.endsWith(`final addon list (2): ${one}, ${comet}`)));
  assert.doesNotMatch(lines.join("\n"), /Home box|my-family|\.example/);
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
  const [elsewhere, torrentio, status] = addons.map(addonLogLabel);
  const streams = await search(addons, ["tt1", "tmdb:1"]);
  assert.deepEqual(
    lines.filter((line) => line.startsWith("[addons]")),
    [
      `[addons] skipped: ${elsewhere}(no-matching-id), ${status}(status-addon)`,
      `[addons] querying 1: ${torrentio}`,
      `[addons] ${torrentio}: imdb returned empty, tmdb matched`,
      `[addons] ${torrentio}: 1 streams`,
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
  const [asked, unasked, local, old, channels, twoIds] = addons.map(addonLogLabel);
  for (const part of [
    asked,
    `${unasked}(no-matching-id)`,
    `${unasked}(other-plugin)`,
    `${local}(stremio-local)`,
    `${old}(retired)`,
    `${channels}[kitsu]`,
    `${twoIds}[kitsu], ${twoIds}[imdb]`,
  ])
    assert.ok(said.includes(part), `${part} in ${said}`);
  assert.doesNotMatch(said, /Home box|my-family/);
});

test("an addon has the same number in every list and two never share one", () => {
  const addons = [addonAt("one"), addonAt("two"), addonAt("three")];
  const labels = addons.map(addonLogLabel);
  assert.equal(new Set(labels).size, 3);
  const [first, , last] = addons;
  assert.deepEqual([last, first].map(addonLogLabel), [labels[2], labels[0]]);
});

test("an id that only one addon uses is not written into the log", async (t) => {
  clearAddonStreamCache();
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const streams = String(input).includes("home") ? [{ url: "https://cdn.example/1" }] : [];
    return Response.json({ streams });
  });
  const lines = logged(t);
  const mine = (host: string, idPrefixes: string[]) => addonAt(host, { idPrefixes });
  const addons = [mine("first", ["tt", "johnshomebox:"]), mine("second", ["johnshomebox"])];
  await search(addons, ["tt1", "johnshomebox:7"]);
  await search([addonAt("third", { types: ["tv"] })], ["johnshomebox7"]);
  const said = lines.join("\n");
  assert.match(said, /imdb returned empty, own id matched/);
  assert.match(said, /\[own id\]/);
  assert.doesNotMatch(said, /johnshomebox/);
});

test("an addon that takes too long is logged by its number", async (t) => {
  clearAddonStreamCache();
  t.mock.method(
    globalThis,
    "fetch",
    (_: string, { signal }: RequestInit) =>
      new Promise((_done, fail) => signal?.addEventListener("abort", () => fail(signal.reason))),
  );
  const lines = logged(t);
  const addons = await withDevLines("src/lib/streams/addons.ts", lines);
  const slow = addonAt("slow");
  const { signal } = new AbortController();
  const request = { type: "movie", ids: ["tt1"] };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const searching = addons.fetchAddonStreams([slow], request, signal);
  await new Promise((next) => setImmediate(next));
  t.mock.timers.tick(5 * 60_000);
  await searching;
  const said = lines.filter((line) => line.includes("timed out"));
  assert.ok(said.length > 0, lines.join("\n"));
  for (const line of said) assert.ok(line.includes(`${addonLogLabel(slow)} timed out`), line);
  assert.doesNotMatch(lines.join("\n"), /Home box|\.example/);
});

test("a subtitle request is logged without the name, the address or the own id of its addon", async () => {
  const lines: string[] = [];
  const asked: string[] = [];
  const failing = "down";
  const safeFetch = async (url: string) => {
    asked.push(url);
    if (url.includes(failing)) throw new Error(url);
    return Response.json({ subtitles: [] });
  };
  const { searchAddons } = await withDevLines("src/lib/subtitles/providers/addons.ts", lines, {
    "@/lib/safe-fetch": { safeFetch, safeFetchLocal: safeFetch },
  });
  const subtitles = { resources: ["subtitles"] };
  const addons = [
    addonAt("takes", { ...subtitles, idPrefixes: ["johnshomebox:"] }),
    addonAt("any", { ...subtitles, idPrefixes: ["zz:"] }),
    addonAt(failing, { ...subtitles, idPrefixes: ["johnshomebox:"] }),
    addonAt("none", { idPrefixes: ["zz:"] }),
  ];
  const candidateIds = ["johnshomebox:7"];
  const asks = { type: "movie", candidateIds, stremioId: "johnshomebox:8", filename: "a.mkv" };
  await searchAddons(addons, asks, 200);
  assert.ok(
    asked.some((url) => url.includes("johnshomebox")),
    "the addon still gets it",
  );
  const said = lines.join("\n");
  for (const a of addons) assert.ok(said.includes(addonLogLabel(a)), said);
  assert.match(said, /own id/);
  assert.doesNotMatch(said, /johnshomebox|Home box|my-family|\.example/);
});

test("the subtitle search does not log the name of an addon either", async () => {
  const lines: string[] = [];
  const log = (...said: unknown[]) => void lines.push(said.join(" "));
  const { searchSubtitles } = evaluateModule(
    "src/lib/subtitles/search.ts",
    quietImports({
      "@/lib/debug": { dinfo: log, dwarn: log },
      "@/lib/streams/addon-detect": { addonLogLabel },
      "./providers/addons": {
        searchAddons: async ([{ manifest }]: Addon[]) => {
          if (manifest.id === "down") throw new Error(PRIVATE);
          return [];
        },
      },
      "./search-query": {
        normalizeSubtitleSearchQuery: (asked: object) => asked,
        subtitleProviderQuery: (asked: object) => asked,
      },
    }),
  );
  const addons = [addonAt("subtitles"), addonAt("down")];
  const providers = { opensubtitles: false, addons: true };
  await searchSubtitles({ type: "movie" }, { providers, addons, preferredLangs: [] });
  const said = lines.join("\n");
  const [works, down] = addons.map(addonLogLabel);
  assert.ok(said.includes(`[subs] addon ${works}: 0 results`), said);
  assert.ok(said.includes(`[subs] addon ${down} failed`), said);
  assert.doesNotMatch(said, /Home box|my-family/);
});

test("nor do the lines that only a developer sees", () => {
  const named: string[] = [];
  const files = globSync(
    "src/{lib/{streams,subtitles},views/{play-picker,big-picture},components/player}/**/*.{ts,tsx}",
  );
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

/** The caught errors that a log line of this source shows as they came. */
function errorsShown(name: string, text: string): string[] {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const shown: string[] = [];
  const isRaw = (node: ts.Node, caught: string[]): boolean => {
    if (ts.isIdentifier(node)) return caught.includes(node.text);
    if (ts.isPropertyAccessExpression(node)) {
      const of = node.expression.getText();
      // The name of an error is its kind. The reason of a promise is the error itself.
      if (node.name.text === "reason" && text.includes(`${of}.status`)) return true;
      return node.name.text !== "name" && isRaw(node.expression, caught);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword)
      return false;
    if (ts.isCallExpression(node) && node.expression.getText() === "failureCodeFor") return false;
    return ts.forEachChild(node, (child) => isRaw(child, caught) || undefined) ?? false;
  };
  /** The names that a parameter or a variable brings, also one that is taken apart. */
  const namesIn = (name: ts.BindingName): string[] =>
    ts.isIdentifier(name)
      ? [name.text]
      : name.elements.flatMap((e) => (ts.isBindingElement(e) ? namesIn(e.name) : []));
  const getsAnError = (node: ts.Node): boolean => {
    const { parent } = node;
    if (ts.isBinaryExpression(parent)) return /\.on[a-z]+$/.test(parent.left.getText());
    if (!ts.isCallExpression(parent)) return false;
    const place = parent.arguments.indexOf(node as ts.Expression);
    const called = parent.expression.getText();
    return called.endsWith(".catch") || (called.endsWith(".then") && place === 1);
  };
  const look = (node: ts.Node, caught: string[]): void => {
    let known = caught;
    if (ts.isCatchClause(node) && node.variableDeclaration)
      known = [...caught, ...namesIn(node.variableDeclaration.name)];
    if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && getsAnError(node))
      known = [...caught, ...node.parameters.flatMap((p) => namesIn(p.name))];
    if (ts.isVariableDeclaration(node) && node.initializer && isRaw(node.initializer, caught))
      caught.push(...namesIn(node.name));
    if (ts.isCallExpression(node)) {
      const called = node.expression.getText();
      const isLog = /^(d(log|info|warn)|console\.\w+)$/.test(called);
      if (isLog && node.arguments.some((given) => isRaw(given, known)))
        shown.push(`${name}: ${node.getText().slice(0, 80)}`);
    }
    ts.forEachChild(node, (child) => look(child, known));
  };
  look(source, []);
  return shown;
}

test("nor do they show an addon's error as it came, which can hold its address", () => {
  for (const line of [
    "try {} catch (ex) { dlog('failed', ex); }",
    "try {} catch (e) { console.warn(`failed: ${e}`); }",
    "load().catch((why) => dwarn(why.message));",
    "if (settled.status !== 'fulfilled') dwarn('failed', settled.reason);",
    "load().then(ok, (e) => dwarn('failed', e));",
    "load().catch(function (e) { dwarn(e); });",
    "image.onerror = (e) => dwarn(e);",
    "try {} catch ({ message }) { dwarn(message); }",
    "try {} catch (e) { const why = String(e); dwarn(why); }",
  ])
    assert.equal(errorsShown("made-up.ts", line).length, 1, line);
  const code = "try {} catch (e) { dwarn(failureCodeFor(e), e instanceof Error ? e.name : ''); }";
  assert.deepEqual(errorsShown("made-up.ts", code), []);
  const answer = "load().then((found) => dlog(found.length), () => {});";
  assert.deepEqual(errorsShown("made-up.ts", answer), []);
  const files = globSync(
    "src/lib/{streams/{addons,aiostatus,pipeline,plugins/*},subtitles/{addon-source,search,providers/addons}}.ts",
  );
  assert.ok(files.length > 6);
  assert.deepEqual(
    files
      .flatMap((file) => errorsShown(file, readFileSync(file, "utf8")))
      // Harbor itself, not an addon.
      .filter((line) => !line.includes("core pipeline failed")),
    [],
  );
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
