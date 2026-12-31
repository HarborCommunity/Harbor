import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { debridAccounts, useDebridClients } from "@/lib/debrid/registry";
import { useSettings } from "@/lib/settings";
import { hasAnimeStreamIds, preferredAnimeImdbStreamId } from "@/lib/streams/stream-ids";
import { imdbIdFoundByTitle } from "@/lib/streams/title-imdb-lookup";
import { buildEpisodePipelineInput } from "@/lib/streams/episode-pipeline-input";
import { runPipeline } from "@/lib/streams/pipeline";
import { pluginCacheTokens } from "@/lib/streams/plugins";
import { buildPickerConfigHash, getPickerCache, setPickerCache } from "@/lib/picker-cache";
import { useStreamIds } from "@/views/play-picker/use-stream-ids";
import { useAddons } from "@/views/play-picker/use-addons";
import { stampAddonOrder } from "@/views/play-picker/picker-utils";
import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode } from "@/lib/view";

export function useSwitcherRefresh(params: {
  meta: Meta;
  episode: PlayEpisode | undefined;
  imdbId: string | null;
  imdbIdVerified: boolean;
  imdbIdGuessed: boolean;
  active: boolean;
}) {
  const { meta, episode, imdbId, imdbIdVerified, imdbIdGuessed, active } = params;
  const { authKey } = useAuth();
  const { settings } = useSettings();
  const debrids = useDebridClients();
  const { addons } = useAddons(authKey, settings);
  const [refreshing, setRefreshing] = useState(false);
  const acRef = useRef<AbortController | null>(null);
  const streamIds = useStreamIds(meta, episode, imdbId);
  const animePreference =
    streamIds && hasAnimeStreamIds(streamIds) ? settings.animePreferImdbStreams : undefined;
  const preferredAnimeImdbId =
    animePreference && streamIds
      ? preferredAnimeImdbStreamId(meta.id, episode, imdbId, imdbIdVerified, streamIds)
      : undefined;
  const foundImdbId = imdbIdFoundByTitle(meta, addons, imdbId, episode, imdbIdGuessed);
  const strictMode = settings.streamFilterLevel === "strict";
  const filterDisabled = settings.streamFilterLevel === "off";
  const configHash = useMemo(
    () =>
      buildPickerConfigHash({
        addons: addons ?? [],
        debridAccounts: debridAccounts(settings),
        scraperKeys: pluginCacheTokens(),
        filterMode: filterDisabled ? "off" : strictMode ? "strict" : "balanced",
        animePreferImdbStreams: animePreference,
        preferredAnimeImdbId,
      }),
    [addons, debrids, filterDisabled, strictMode, animePreference, preferredAnimeImdbId],
  );

  useEffect(() => {
    setRefreshing(false);
    return () => acRef.current?.abort();
  }, [configHash]);

  const refresh = useCallback(async () => {
    if (!addons || !streamIds) return;
    acRef.current?.abort();
    const ac = new AbortController();
    acRef.current = ac;
    setRefreshing(true);
    try {
      const input = buildEpisodePipelineInput({
        meta,
        episode,
        imdbId,
        imdbIdVerified: imdbIdVerified || (imdbIdGuessed ? false : undefined),
        streamIds,
        addons,
        debrids,
        settings,
        strictMode,
        filterDisabled,
      });
      const result = await runPipeline(input, ac.signal, (partial) => {
        if (ac.signal.aborted || partial.picker.all.length === 0) return;
        stampAddonOrder(partial.picker.all, partial.raw.addon);
        setPickerCache(meta, episode, partial, configHash, false, animePreference, foundImdbId);
      });
      if (ac.signal.aborted) return;
      stampAddonOrder(result.picker.all, result.raw.addon);
      setPickerCache(meta, episode, result, configHash, true, animePreference, foundImdbId);
    } catch {
      // keep the existing cache on failure
    } finally {
      if (!ac.signal.aborted) setRefreshing(false);
    }
  }, [
    addons,
    debrids,
    meta,
    episode,
    imdbId,
    imdbIdVerified,
    imdbIdGuessed,
    settings,
    streamIds,
    configHash,
    animePreference,
    foundImdbId,
    strictMode,
    filterDisabled,
  ]);

  const autoFilledRef = useRef<string | null>(null);
  useEffect(() => {
    if (!active) {
      autoFilledRef.current = null;
      return;
    }
    if (!addons || !streamIds) return;
    const stamp = JSON.stringify([
      meta.id,
      episode?.season,
      episode?.episode,
      episode?.videoId,
      configHash,
      foundImdbId,
    ]);
    if (autoFilledRef.current === stamp) return;
    if (getPickerCache(meta, episode, configHash, foundImdbId)?.complete) return;
    autoFilledRef.current = stamp;
    void refresh();
  }, [active, addons, meta, episode, refresh, configHash, foundImdbId, streamIds]);

  return { refreshing, refresh };
}
