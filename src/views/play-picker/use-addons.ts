import { filterAdultAddons } from "@/lib/addons-store/adult-filter";
import { useEffect, useState } from "react";
import {
  fetchInstalledAddons,
  fetchManifestAt,
  filterEnabled,
  loadInstalled,
} from "@/lib/addon-store";
import { cachedUserAddons, withDebridKeys, type Addon } from "@/lib/addons";
import { resolveEffectiveStremioAuthKey } from "@/lib/auth";
import { isNuvioSignedIn, isNuvioProviderActive } from "@/lib/nuvio/nuvio-client";
import { answeredNuvioAddons, fetchNuvioAddons } from "@/lib/nuvio/nuvio-sync";
import { recordStremioAddons, recordNuvioAddons } from "@/lib/nuvio/nuvio-addon-registry";
import { applyOrderToItems, loadDisplayOrder } from "@/lib/addons-store/reorder";
import type { useSettings } from "@/lib/settings";
import {
  isRetiredTorboxAddon,
  isStatusOnlyAddon,
  isStremioLocalAddon,
} from "@/lib/streams/addon-detect";
import { declaresStream } from "@/lib/streams/addon-priority";
import {
  installedStreamPluginsSync,
  loadStreamPlugins,
  pluginAddons,
  pluginListKey,
  setStreamPluginConfig,
  subscribeStreamPluginList,
} from "@/lib/streams/plugins";

type Settings = ReturnType<typeof useSettings>["settings"];

function hasAnyResources(a: Addon): boolean {
  return (a.manifest.resources ?? []).length > 0;
}

/** Whether an addon is asked for streams, or may be once its manifest can be read. */
function mayStream(a: Addon): boolean {
  if (isStatusOnlyAddon(a) || isStremioLocalAddon(a) || isRetiredTorboxAddon(a)) return false;
  return !hasAnyResources(a) || declaresStream(a);
}

type Known = {
  /** Every list was read and nothing in them, switched off or not, brings streams. */
  noStreamAddon: boolean;
  /** An account gave no list, or an addon no manifest: there may be more than Harbor could ask. */
  unreadAddons: boolean;
};

const NOTHING_KNOWN: Known = { noStreamAddon: false, unreadAddons: false };

async function resolveManifests(addons: Addon[]): Promise<Addon[]> {
  return Promise.all(
    addons.map(async (a) => {
      if (hasAnyResources(a)) return a;
      const manifest = await fetchManifestAt(a.transportUrl).catch(() => null);
      return manifest ? { ...a, manifest } : a;
    }),
  );
}

export function useAddons(
  authKey: string | null,
  settings: Settings,
): {
  addons: Addon[] | null;
} & Known {
  const [addons, setAddons] = useState<Addon[] | null>(null);
  const [known, setKnown] = useState(NOTHING_KNOWN);
  const [pluginTick, setPluginTick] = useState(0);
  const [listTick, setListTick] = useState(0);
  useEffect(() => {
    const onChange = () => setListTick((n) => n + 1);
    // Without "harbor:addons-changed": it also tells of newer manifests, which would start a search over.
    const events = [
      "harbor:active-profile-changed",
      "harbor:account-addons-arrived",
      "harbor:account-provider-changed",
      "harbor:nuvio-profile-changed",
      "harbor:nuvio-state-changed",
      "harbor:nuvio-addons-changed",
    ];
    for (const event of events) window.addEventListener(event, onChange);
    return () => {
      for (const event of events) window.removeEventListener(event, onChange);
    };
  }, []);
  useEffect(() => {
    let last = pluginListKey();
    return subscribeStreamPluginList(() => {
      const next = pluginListKey();
      if (next === last) return;
      last = next;
      setPluginTick((n) => n + 1);
    });
  }, []);
  useEffect(() => {
    let cancelled = false;
    setKnown(NOTHING_KNOWN);
    const debridKeys = {
      rdKey: settings.rdKey,
      tbKey: settings.tbKey,
      adKey: settings.adKey,
      pmKey: settings.pmKey,
      dlKey: settings.dlKey,
    };
    (async () => {
      const isNuvio = isNuvioProviderActive();
      const nuvioAddonMode = settings.nuvioAddonMode ?? "separate";

      const stremioKey = resolveEffectiveStremioAuthKey(authKey);
      const answer =
        (!isNuvio || nuvioAddonMode === "combined") && stremioKey
          ? await cachedUserAddons(stremioKey).catch(() => null)
          : [];
      const stremioAddons = filterEnabled(answer ?? []);
      const asksNuvio = (isNuvio || nuvioAddonMode === "combined") && isNuvioSignedIn();
      const allNuvio = asksNuvio ? await fetchNuvioAddons().catch(() => []) : [];
      const nuvioAddons = filterEnabled(allNuvio);
      const nuvioAnswer = asksNuvio ? answeredNuvioAddons() : [];
      const allInstalled = await fetchInstalledAddons().catch(() => []);
      const installed = filterEnabled(allInstalled);
      if (cancelled) return;
      if (answer && (!isNuvio || nuvioAddonMode === "combined")) {
        recordStremioAddons(stremioAddons);
      }
      if (nuvioAddons.length > 0) recordNuvioAddons(nuvioAddons);
      const merged: Addon[] = [];
      const idxByUrl = new Map<string, number>();
      const candidateAddons =
        isNuvio && nuvioAddonMode === "separate"
          ? [...nuvioAddons, ...installed]
          : !isNuvio
            ? [...stremioAddons, ...installed]
            : [...stremioAddons, ...nuvioAddons, ...installed];
      for (const a of candidateAddons) {
        const existingIdx = idxByUrl.get(a.transportUrl);
        if (existingIdx === undefined) {
          idxByUrl.set(a.transportUrl, merged.length);
          merged.push(a);
          continue;
        }
        if (!hasAnyResources(merged[existingIdx]) && hasAnyResources(a)) {
          merged[existingIdx] = a;
        }
      }
      const resolved = await resolveManifests(merged);
      if (cancelled) return;
      // What is installed on this PC does not count while Nuvio has a list of its own.
      const allHere =
        (isNuvio && allNuvio.length > 0) || allInstalled.length >= loadInstalled().length;
      const read = new Map(resolved.map((a) => [a.transportUrl, a]));
      const anyMayStream = [...(answer ?? []), ...(nuvioAnswer ?? []), ...allNuvio, ...allInstalled]
        .map((a) => (hasAnyResources(a) ? a : (read.get(a.transportUrl) ?? a)))
        .some(mayStream);
      const unreadAddons =
        !answer ||
        !allHere ||
        // An older list was still asked.
        (!nuvioAnswer && allNuvio.length === 0) ||
        resolved.some((a) => !hasAnyResources(a) && mayStream(a));
      const noneStreams = !unreadAddons && !!nuvioAnswer && !anyMayStream;
      merged.length = 0;
      merged.push(...filterAdultAddons(resolved, settings.hideContent.adult !== false));
      const savedOrder = loadDisplayOrder();
      if (savedOrder.length > 0) {
        const ordered = applyOrderToItems(merged, savedOrder);
        merged.length = 0;
        merged.push(...ordered);
      }
      const userStreamCount = merged.filter(declaresStream).length;
      const list = withDebridKeys(merged, debridKeys);
      console.info(
        `[picker] authKey=${authKey ? "yes" : "no"} tbKey=${settings.tbKey ? "set" : "EMPTY"} stremioAddons=${stremioAddons.length} installed=${installed.length} merged=${merged.length} userStreamCount=${userStreamCount}`,
      );
      // The store is read even while the switch keeps the extensions back: an item that names the
      // plugin that listed it is still that plugin's to answer, and answering needs the installed
      // set. Reading it starts no runtime; only querying one does.
      await loadStreamPlugins();
      if (cancelled) return;
      setStreamPluginConfig({ tmdbKey: settings.tmdbKey });
      if (settings.pluginsEnabled) {
        // The switch holds back the extensions that have a page of their own. A plugin with no rows
        // of its own is asked either way: holding it back would leave it unreachable.
        list.push(
          ...pluginAddons({
            groupByRepo: settings.pluginsGroupByRepo,
            includeExtensions: settings.pluginsOutsideTab,
          }),
        );
        void import("@/lib/plugins/auto-check").then((m) =>
          m.schedulePluginAutoCheck(settings.pluginsAutoCheck),
        );
      }
      console.info(
        `[picker] final addon list (${list.length}): ${list.map((a) => a.manifest.name).join(", ")}`,
      );
      const noStreamAddon = noneStreams && installedStreamPluginsSync().length === 0;
      setKnown({ noStreamAddon, unreadAddons });
      setAddons(list);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    authKey,
    settings.rdKey,
    settings.tbKey,
    settings.adKey,
    settings.pmKey,
    settings.dlKey,
    settings.tmdbKey,
    settings.pluginsEnabled,
    settings.pluginsOutsideTab,
    settings.pluginsGroupByRepo,
    pluginTick,
    listTick,
    settings.nuvioAddonMode,
    settings.accountProvider,
    settings.hideContent.adult,
  ]);

  return { addons, ...known };
}
