import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import * as addonDetect from "../src/lib/streams/addon-detect.ts";
import * as addonPriority from "../src/lib/streams/addon-priority.ts";
import { evaluateModule, withDomPage } from "./helpers/module-dom";

const addon = { transportUrl: "https://a.invalid/manifest.json", manifest: { id: "a", name: "a" } };

type Extra = {
  /** Switched off by hand. */
  off?: unknown[];
  /** Installed on this device; none of them can be read. */
  stored?: unknown[];
  /** The list of a signed-in Nuvio account that is combined with the Stremio one. Null: no answer. */
  nuvio?: unknown[] | null;
  plugins?: unknown[];
  pluginsEnabled?: boolean;
};

/** What the picker writes down as the add-ons of the Stremio account, and to the log. */
async function openPicker(
  account: () => Promise<unknown[]>,
  { off = [], stored = [], nuvio, plugins = [], pluginsEnabled = true }: Extra = {},
) {
  const recorded: number[] = [];
  const log: string[] = [];
  const { useAddons } = evaluateModule("src/views/play-picker/use-addons.ts", {
    "@/lib/addon-store": {
      fetchInstalledAddons: async () => [],
      loadInstalled: () => stored,
      fetchManifestAt: async () => null,
      filterEnabled: (list: unknown[]) => list.filter((a) => !off.includes(a)),
    },
    "@/lib/addons": { cachedUserAddons: account, withDebridKeys: (list: unknown[]) => list },
    "@/lib/auth": { resolveEffectiveStremioAuthKey: () => "made-up" },
    "@/lib/who-is-there": { useWhoIsThere: () => "somebody" },
    "@/lib/nuvio/nuvio-client": {
      isNuvioSignedIn: () => nuvio !== undefined,
      isNuvioProviderActive: () => false,
    },
    "@/lib/nuvio/nuvio-sync": {
      fetchNuvioAddons: async () => nuvio ?? [],
      answeredNuvioAddons: () => nuvio ?? null,
    },
    "@/lib/nuvio/nuvio-addon-registry": {
      recordStremioAddons: (list: unknown[]) => recorded.push(list.length),
      recordNuvioAddons: () => {},
    },
    "@/lib/addons-store/adult-filter": { filterAdultAddons: (list: unknown) => list },
    "@/lib/addons-store/reorder": { applyOrderToItems: () => {}, loadDisplayOrder: () => [] },
    "@/lib/streams/addon-detect": addonDetect,
    "@/lib/streams/addon-priority": addonPriority,
    "@/lib/plugins/auto-check": { schedulePluginAutoCheck: () => {} },
    "@/lib/streams/plugins": {
      loadStreamPlugins: async () => {},
      installedStreamPluginsSync: () => plugins,
      pluginAddons: () => plugins,
      pluginListKey: () => "",
      setStreamPluginConfig: () => {},
      subscribeStreamPluginList: () => () => {},
    },
  });
  let missing = false;
  const hideContent = {};
  const Picker = () => {
    const settings = {
      tbKey: "a-secret-key",
      hideContent,
      nuvioAddonMode: "combined",
      pluginsEnabled,
    };
    const found = useAddons("made-up", settings as never);
    missing = found.noStreamAddon;
    return null;
  };
  const info = console.info;
  console.info = (...words) => log.push(words.join(" "));
  try {
    await withDomPage(({ render }) => render(createElement(Picker)));
  } finally {
    console.info = info;
  }
  return { recorded, log: log.join("\n"), missing };
}

test("the picker does not remember a missed answer as an account without add-ons", async () => {
  assert.deepEqual((await openPicker(async () => [addon])).recorded, [1]);
  const missed = await openPicker(async () => {
    throw new Error("no answer");
  });
  assert.deepEqual(missed.recorded, []);
});

test("the picker's log says that a debrid key is set, not what it is", async () => {
  const { log } = await openPicker(async () => []);
  assert.match(log, /tbKey=set/);
  assert.doesNotMatch(log, /a-secret/);
});

test("the picker calls a stream addon missing only when it knows that none is there", async () => {
  const having = (resources?: unknown[], id = "a", transportUrl = addon.transportUrl) => ({
    transportUrl,
    manifest: { id, name: id, resources },
  });
  const missing = async (list: unknown[], extra?: Extra) =>
    (await openPicker(async () => list, extra)).missing;
  const streams = having(["stream"]);
  const details = having(["catalog", "meta"], "b", "https://b.invalid/manifest.json");
  assert.equal(await missing([]), true);
  assert.equal(await missing([details]), true);
  assert.equal(await missing([details, streams]), false);
  assert.equal(await missing([having([{ name: "stream", types: ["movie"] }])]), false);
  assert.equal(await missing([having()]), false, "its manifest could not be read");
  assert.equal(
    await missing([details, streams], { off: [streams] }),
    false,
    "it is only switched off",
  );
  for (const id of ["org.stremio.local", "app.torbox.stremio", "aiostatus"])
    assert.equal(await missing([having(["stream"], id)]), true, `${id} is never asked`);
  assert.equal(await missing([], { stored: [{}] }), false, "one here could not be read");
  assert.equal(await missing([], { nuvio: null }), false, "Nuvio did not answer");
  assert.equal(await missing([], { nuvio: [] }), true);
  assert.equal(await missing([], { nuvio: [details] }), true);
  assert.equal(await missing([], { nuvio: [streams] }), false);
  for (const pluginsEnabled of [true, false])
    assert.equal(
      await missing([], { plugins: [streams], pluginsEnabled }),
      false,
      "a plugin is there",
    );
  const unread = await openPicker(async () => {
    throw new Error("no answer");
  });
  assert.equal(unread.missing, false, "the account did not answer");
});
