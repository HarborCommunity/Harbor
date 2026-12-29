import { filterAdultAddons } from "@/lib/addons-store/adult-filter";
import { useCallback, useEffect, useState } from "react";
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
import { recordStremioAddons } from "@/lib/nuvio/nuvio-addon-registry";
import { applyOrderToItems, loadDisplayOrder } from "@/lib/addons-store/reorder";
import type { useSettings } from "@/lib/settings";
import { compareVersions } from "@/lib/updater/compare-versions";
import {
  addonLogLabel,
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
import { useWhoIsThere } from "@/lib/who-is-there";

type Settings = ReturnType<typeof useSettings>["settings"];

function hasAnyResources(a: Addon): boolean {
  return (a.manifest.resources ?? []).length > 0;
}

/** Addons that are never asked for streams, whatever they offer. */
function neverAsked(a: Addon): boolean {
  return isStatusOnlyAddon(a) || isStremioLocalAddon(a) || isRetiredTorboxAddon(a);
}

type Known = {
  addons: Addon[] | null;
  /** Every list was read and nothing in them, switched off or not, brings streams. */
  noStreamAddon: boolean;
  /** An account gave no list, or an addon no manifest: there may be more than Harbor could ask. */
  unreadAddons: boolean;
};

const NOTHING_KNOWN: Known = { addons: null, noStreamAddon: false, unreadAddons: false };

/**
 * An account keeps the manifest from the day of installing, so of two copies the newer one says what
 * the add-on answers for. Name and catalogs stay: people change those in their account.
 */
function withNewerAnswers(kept: Addon, other: Addon): Addon {
  const { version = "", resources, types, idPrefixes } = other.manifest;
  if (!hasAnyResources(other) || other.manifest.id !== kept.manifest.id) return kept;
  if (compareVersions(version, kept.manifest.version ?? "") <= 0) return kept;
  return { ...kept, manifest: { ...kept.manifest, version, resources, types, idPrefixes } };
}

/** The addons with their manifests and those among them, by address, whose manifest is known. */
async function resolveManifests(addons: Addon[]) {
  const read = new Map<string, Addon>();
  const resolved = await Promise.all(
    addons.map(async (a) => {
      const manifest = hasAnyResources(a)
        ? a.manifest
        : await fetchManifestAt(a.transportUrl).catch(() => null);
      if (!manifest) return a;
      const known = { ...a, manifest };
      read.set(a.transportUrl, known);
      return known;
    }),
  );
  return { resolved, read };
}

export function useAddons(
  authKey: string | null,
  settings: Settings,
): Known & {
  /** Asks for the lists once more. */
  readAgain: () => void;
} {
  const owner = `${authKey ?? ""}|${useWhoIsThere()}`;
  const [known, setKnown] = useState({ owner: "", ...NOTHING_KNOWN });
  const [pluginTick, setPluginTick] = useState(0);
  const [listTick, setListTick] = useState(0);
  const readAgain = useCallback(() => setListTick((n) => n + 1), []);
  useEffect(() => {
    // Without "harbor:addons-changed": it also tells of newer manifests, which would start a search over.
    const events = [
      "harbor:account-addons-arrived",
      "harbor:account-provider-changed",
      "harbor:nuvio-profile-changed",
      "harbor:nuvio-state-changed",
      "harbor:nuvio-addons-changed",
    ];
    for (const event of events) window.addEventListener(event, readAgain);
    return () => {
      for (const event of events) window.removeEventListener(event, readAgain);
    };
  }, [readAgain]);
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
      // Somebody else may be signed in by now, or nobody.
      const isTheirs = resolveEffectiveStremioAuthKey() === stremioKey;
      if (answer && isTheirs && (!isNuvio || nuvioAddonMode === "combined")) {
        recordStremioAddons(answer);
      }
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
        const kept = merged[existingIdx];
        merged[existingIdx] =
          !hasAnyResources(kept) && hasAnyResources(a) ? a : withNewerAnswers(kept, a);
      }
      const { resolved, read } = await resolveManifests(merged);
      if (cancelled) return;
      // While Nuvio has a list of its own, fetchInstalledAddons gives that one and not what is on this PC.
      const allHere =
        (isNuvio && allNuvio.length > 0) || allInstalled.length >= loadInstalled().length;
      const listed = [...(answer ?? []), ...(nuvioAnswer ?? []), ...allNuvio, ...allInstalled];
      const anyMayStream = listed.some((a) => {
        const known = hasAnyResources(a) ? a : read.get(a.transportUrl);
        return !neverAsked(a) && (!known || declaresStream(known));
      });
      const unreadAddons =
        !answer ||
        !allHere ||
        // Without an answer from Nuvio, the list kept on this PC is the one that is searched.
        (!nuvioAnswer &&
          !nuvioAddons.some(
            (a) => !neverAsked(a) && declaresStream(read.get(a.transportUrl) ?? a),
          )) ||
        resolved.some((a) => !read.has(a.transportUrl) && !neverAsked(a));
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
        `[picker] final addon list (${list.length}): ${list.map(addonLogLabel).join(", ")}`,
      );
      const noStreamAddon = noneStreams && installedStreamPluginsSync().length === 0;
      setKnown({ owner, addons: list, noStreamAddon, unreadAddons });
    })();
    return () => {
      cancelled = true;
    };
  }, [
    authKey,
    owner,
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

  // What is known of one account or person is not said of the next, nor are their addons asked.
  const { addons, noStreamAddon, unreadAddons } = known.owner === owner ? known : NOTHING_KNOWN;
  return { addons, noStreamAddon, unreadAddons, readAgain };
}
