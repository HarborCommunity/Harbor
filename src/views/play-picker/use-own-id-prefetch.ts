import { useEffect } from "react";
import type { Addon } from "@/lib/addons";
import type { Meta } from "@/lib/cinemeta";
import { getPickerCache } from "@/lib/picker-cache";
import type { Settings } from "@/lib/settings";
import { fetchAddonStreams } from "@/lib/streams/addons";
import { buildStreamIdsWithIdentity } from "@/lib/streams/anime-identity";
import { buildEpisodePipelineInput } from "@/lib/streams/episode-pipeline-input";
import { isPluginAddon } from "@/lib/streams/plugins/addon";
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
  useEffect(() => {
    if (!lookingUp || !addons) return;
    if (getPickerCache(meta, episode, configHash)?.complete) return;
    const ac = new AbortController();
    void (async () => {
      const streamIds = await buildStreamIdsWithIdentity(
        meta.id,
        episode,
        null,
        meta.behaviorHints?.defaultVideoId,
        meta.name,
      );
      if (ac.signal.aborted) return;
      const input = buildEpisodePipelineInput({
        meta,
        episode,
        imdbId: null,
        streamIds,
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
    return () => ac.abort();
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
