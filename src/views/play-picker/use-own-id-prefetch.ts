import { useEffect, useRef } from "react";
import type { Addon } from "@/lib/addons";
import { isAddonNativeMeta, narrowMediaType, type Meta } from "@/lib/cinemeta";
import { getPickerCache } from "@/lib/picker-cache";
import type { Settings } from "@/lib/settings";
import { fetchAddonStreams } from "@/lib/streams/addons";
import { buildStreamIdsWithIdentity } from "@/lib/streams/anime-identity";
import { buildEpisodePipelineInput } from "@/lib/streams/episode-pipeline-input";
import { isPluginAddon } from "@/lib/streams/plugins/addon";
import { NOT_NEEDED } from "@/lib/streams/prefetch-request";
import { isUnknownTitle, releaseOf } from "@/lib/streams/title-imdb-lookup";
import type { PlayEpisode } from "@/lib/view";

/** Asks the addons that take a title's own id while its IMDb id is looked up. The search takes over the answers. */
export function useOwnIdPrefetch({
  meta,
  episode,
  addons,
  settings,
  configHash,
  lookingUp,
}: {
  meta: Meta;
  episode: PlayEpisode | undefined;
  addons: Addon[] | null;
  settings: Settings;
  configHash: string;
  lookingUp: boolean;
}): void {
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, [meta.id, meta.type, episode?.season, episode?.episode, episode?.videoId]);
  useEffect(() => {
    // A TMDB title waits as well, but its search asks by the IMDb id where an addon takes both.
    if (!lookingUp || !addons || !isAddonNativeMeta(meta)) return;
    const stored = getPickerCache(meta, episode, configHash);
    // A list without the title's IMDb id is searched again once the lookup finds one.
    const isFinal = () =>
      !!stored?.foundImdbId ||
      isUnknownTitle(narrowMediaType(meta.type), meta.name, releaseOf(meta));
    if (stored?.complete && isFinal()) return;
    const ac = new AbortController();
    void (async () => {
      const streamIds = await buildStreamIdsWithIdentity(
        meta.id,
        episode,
        null,
        meta.behaviorHints?.defaultVideoId,
        meta.name,
      );
      const input = buildEpisodePipelineInput({
        meta,
        episode,
        imdbId: null,
        // The episode may name an IMDb id, which would be asked for instead of the title's own one.
        streamIds: streamIds.filter((id) => !/^tt\d/.test(id)),
        // A plugin gets the IMDb id together with the title, so it has to wait for it.
        addons: addons.filter((addon) => !isPluginAddon(addon)),
        debrids: [],
        settings,
        strictMode: false,
        filterDisabled: false,
        resolvePinnedPlugin: false,
      });
      await fetchAddonStreams(
        input.addons,
        input.request,
        ac.signal,
        undefined,
        undefined,
        input.addonTimeoutMs,
        input.addonRanks,
        input.forcedAddonBases,
        "keep-empty",
      );
    })().catch(() => {});
    // The search of the same title takes over what is still open.
    return () => ac.abort(left.current ? NOT_NEEDED : undefined);
  }, [
    lookingUp,
    addons,
    configHash,
    settings.addonTimeoutSec,
    meta.id,
    meta.type,
    meta.behaviorHints?.defaultVideoId,
    episode?.season,
    episode?.episode,
    episode?.videoId,
  ]);
}
