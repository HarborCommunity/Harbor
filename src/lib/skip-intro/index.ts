import { useEffect, useMemo, useState } from "react";
import type { Meta } from "../cinemeta";
import type { Chapter } from "../player/bridge";
import type { PlayEpisode, PlayerStreamRef } from "../view";
import { animeIdentityEligible, resolveAnimeIdentity } from "../streams/anime-identity";
import { fetchAdSegments } from "./adcorpus";
import {
  animeEntryOf,
  fetchAnimeAniSkipSegments,
  fetchAnimeIntroDbSegments,
  isAniSkipEntry,
} from "./anime-entry";
import { fingerprint } from "./fingerprint";
import { chaptersToSegments } from "./chapters";
import { dropOutvoted, dropSelfContradicting } from "./consensus";
import { fetchIntroDbAppSegments } from "./introdb-app";
import { fetchSkipDbSegments } from "./skipdb";
import { fetchIntroDbSegments, readTheIntroDbKey, setTheIntroDbApiKey } from "./theintrodb";
import type { SkipSegment } from "./types";
import { SKIP_SEGMENT_END_GUARD_SEC } from "./pill-progress";
import { getLocalCache } from "../simkl/activities";
import { useSettings } from "../settings";

export type { SkipSegment, SkipKind, SkipSource } from "./types";
export {
  resolveSkipPillProgress,
  resolveSkipPillWindowMs,
  resolveSkipPillWindowProgress,
  SKIP_SEGMENT_END_GUARD_SEC,
} from "./pill-progress";

const MIN_OUTRO_START_FRACTION = 0.5;
const MAX_SEGMENT_SEC = 360;

export function mergeSegments(sourcesInPriority: SkipSegment[][]): SkipSegment[] {
  const merged: SkipSegment[] = [];
  for (const list of sourcesInPriority) {
    if (!list) continue;
    for (const segment of list) {
      const hasOverlap = merged.some(
        (existing) => segment.startSec < existing.endSec && segment.endSec > existing.startSec,
      );
      if (!hasOverlap) merged.push(segment);
    }
  }
  return merged.sort((a, b) => a.startSec - b.startSec);
}

function resolveAnimeToExternalId(metaId: string): string | null {
  if (!metaId.startsWith("kitsu:")) return null;
  const kitsuStr = metaId.slice("kitsu:".length).split(":")[0];
  try {
    const cache = getLocalCache();
    if (!cache) return null;
    const simklId = cache.kitsuToSimkl[kitsuStr];
    if (simklId == null) return null;
    const imdbEntry = Object.entries(cache.imdbToSimkl).find(([, sid]) => sid === simklId);
    if (imdbEntry) return imdbEntry[0];
    const tmdbEntry = Object.entries(cache.tmdbToSimkl).find(([, sid]) => sid === simklId);
    if (tmdbEntry) {
      const tmdbKey = tmdbEntry[0];
      if (tmdbKey.startsWith("movie:")) return `tmdb:movie:${tmdbKey.slice("movie:".length)}`;
      if (tmdbKey.startsWith("tv:")) return `tmdb:tv:${tmdbKey.slice("tv:".length)}`;
    }
  } catch (e) {
    console.error("Failed to resolve anime ID to external ID", e);
  }
  return null;
}

export function useSkipSegments(
  meta: Meta,
  episode: PlayEpisode | undefined,
  chapters: Chapter[],
  durationSec: number,
  adSegments: SkipSegment[] = [],
): SkipSegment[] {
  const [aniSkip, setAniSkip] = useState<SkipSegment[]>([]);
  const [introDb, setIntroDb] = useState<SkipSegment[]>([]);
  const [skipDb, setSkipDb] = useState<SkipSegment[]>([]);
  const [introDbApp, setIntroDbApp] = useState<SkipSegment[]>([]);
  const { settings } = useSettings();
  const theIntroDbKey = readTheIntroDbKey(settings);
  const resolvedExternalId = useMemo(() => resolveAnimeToExternalId(meta.id), [meta.id]);
  const ownEntry = animeEntryOf(meta, episode);
  const isOwnEnough = isAniSkipEntry(ownEntry);
  // AniSkip answers to MAL ids, which only an anime entry reaches. A tt-opened anime already
  // resolves to its entry through AniZip when streams are requested, so reuse that answer
  // rather than leaving every IMDb-opened anime without skip times.
  const coords = useMemo(
    () => ({
      season: episode?.season ?? null,
      episode: episode?.episode ?? null,
      imdbSeason: episode?.imdbSeason ?? null,
      imdbEpisode: episode?.imdbEpisode ?? null,
    }),
    [episode?.season, episode?.episode, episode?.imdbSeason, episode?.imdbEpisode],
  );
  const episodeImdbId = episode?.imdbId ?? null;
  const [mapped, setMapped] = useState<string | null>(null);
  useEffect(() => {
    setMapped(null);
    if (isOwnEnough || !animeIdentityEligible(meta.id, episode)) return;
    let cancelled = false;
    resolveAnimeIdentity(meta.id, episodeImdbId, coords)
      .then((identity) => {
        if (!cancelled && identity) setMapped(identity.streamId);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.id, isOwnEnough, episodeImdbId, coords]);
  const aniSkipEntry = isOwnEnough ? ownEntry : mapped;
  const introSeason = episode?.imdbSeason ?? episode?.season;
  const introEpisode = episode?.imdbEpisode ?? episode?.episode;
  const introDbId =
    meta.id.startsWith("tt") || meta.id.startsWith("tmdb:")
      ? meta.id
      : episode?.imdbId && episode.imdbId.startsWith("tt")
        ? episode.imdbId
        : resolvedExternalId || meta.id;
  const hasIntroDbId = introDbId.startsWith("tmdb:") || introDbId.startsWith("tt");
  const introDbAsk = [introDbId, introSeason, introEpisode, durationSec, theIntroDbKey].join("|");
  const [unanswered, setUnanswered] = useState<string | null>(null);
  // TheIntroDB knows some anime episodes only by the anime's own id.
  const animeEntry = hasIntroDbId && unanswered !== introDbAsk ? null : (ownEntry ?? mapped);
  const skipImdbId = meta.id.startsWith("tt")
    ? meta.id
    : episode?.imdbId && episode.imdbId.startsWith("tt")
      ? episode.imdbId
      : resolvedExternalId && resolvedExternalId.startsWith("tt")
        ? resolvedExternalId
        : null;

  useEffect(() => {
    setTheIntroDbApiKey(theIntroDbKey);
  }, [theIntroDbKey]);

  useEffect(() => {
    setAniSkip([]);
    if (!aniSkipEntry || durationSec <= 0) return;
    let cancelled = false;
    fetchAnimeAniSkipSegments(aniSkipEntry, { durationSec, isOver: () => cancelled })
      .then((segs) => {
        if (!cancelled) setAniSkip(segs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [aniSkipEntry, durationSec]);

  useEffect(() => {
    setIntroDb([]);
    // A later return to this question starts with the IMDb or TMDB id again, since the answer may have failed.
    setUnanswered((last) => (last === introDbAsk ? last : null));
    if (durationSec <= 0) return;
    if (!hasIntroDbId && !animeEntry) return;
    let cancelled = false;
    const ep =
      introSeason != null && introEpisode != null
        ? { season: introSeason, episode: introEpisode }
        : undefined;
    const found = animeEntry
      ? fetchAnimeIntroDbSegments(animeEntry, { durationSec, isOver: () => cancelled })
      : fetchIntroDbSegments(introDbId, ep, durationSec);
    found
      .then((segs) => {
        if (cancelled) return;
        setIntroDb(segs);
        if (!segs.length) setUnanswered(introDbAsk);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [introDbAsk, hasIntroDbId, animeEntry]);

  useEffect(() => {
    setSkipDb([]);
    if (!skipImdbId || durationSec <= 0) return;
    let cancelled = false;
    const ep =
      introSeason != null && introEpisode != null
        ? { season: introSeason, episode: introEpisode }
        : undefined;
    fetchSkipDbSegments(skipImdbId, ep, durationSec)
      .then((segs) => {
        if (!cancelled) setSkipDb(segs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [skipImdbId, introSeason, introEpisode, durationSec]);

  useEffect(() => {
    setIntroDbApp([]);
    if (!skipImdbId || introSeason == null || introEpisode == null) return;
    let cancelled = false;
    fetchIntroDbAppSegments(skipImdbId, { season: introSeason, episode: introEpisode })
      .then((segs) => {
        if (!cancelled) setIntroDbApp(segs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [skipImdbId, introSeason, introEpisode]);

  const fromChapters = useMemo(
    () => chaptersToSegments(chapters, durationSec),
    [chapters, durationSec],
  );

  return useMemo(() => {
    const base = mergeSegments(
      dropOutvoted(
        [adSegments, aniSkip, skipDb, introDb, introDbApp, fromChapters].map(dropSelfContradicting),
      ),
    );
    if (durationSec <= 0) return base;
    const minOutroStart = durationSec * MIN_OUTRO_START_FRACTION;
    return base
      .filter((s) => s.startSec < durationSec)
      .map((s) => (s.endSec > durationSec ? { ...s, endSec: durationSec } : s))
      .filter((s) => {
        const len = s.endSec - s.startSec;
        return len >= 2 && len <= MAX_SEGMENT_SEC;
      })
      .filter((s) => s.kind !== "outro" || s.startSec >= minOutroStart);
  }, [aniSkip, skipDb, introDb, introDbApp, fromChapters, durationSec, adSegments]);
}

export function useAdSegments(
  metaId: string,
  imdbId: string | null,
  streamRef: PlayerStreamRef | undefined,
  url: string,
  enabled: boolean,
): SkipSegment[] {
  const [segs, setSegs] = useState<SkipSegment[]>([]);
  const fp = useMemo(
    () => fingerprint(metaId, imdbId, streamRef, url),
    [metaId, imdbId, streamRef, url],
  );
  useEffect(() => {
    setSegs([]);
    if (!enabled) return;
    let cancelled = false;
    fetchAdSegments(fp.content, fp.source, true)
      .then((s) => {
        if (!cancelled) setSegs(s);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, fp.content, fp.source]);
  return segs;
}

export function activeSegment(segments: SkipSegment[], positionSec: number): SkipSegment | null {
  for (const s of segments) {
    if (positionSec >= s.startSec && positionSec < s.endSec - SKIP_SEGMENT_END_GUARD_SEC) return s;
  }
  return null;
}

export function prefetchSegments(meta: Meta, episode?: PlayEpisode): void {
  const ownEntry = animeEntryOf(meta, episode);
  const warm = (entry: string) => fetchAnimeAniSkipSegments(entry, { durationSec: 0 });
  if (isAniSkipEntry(ownEntry)) {
    warm(ownEntry).catch(() => {});
  } else if (animeIdentityEligible(meta.id, episode)) {
    resolveAnimeIdentity(meta.id, episode?.imdbId ?? null, episode)
      .then((identity) => (identity ? warm(identity.streamId) : undefined))
      .catch(() => {});
  }

  const resolvedExternalId = resolveAnimeToExternalId(meta.id);
  const introDbId =
    meta.id.startsWith("tt") || meta.id.startsWith("tmdb:")
      ? meta.id
      : episode?.imdbId && episode.imdbId.startsWith("tt")
        ? episode.imdbId
        : resolvedExternalId || meta.id;

  if (introDbId.startsWith("tmdb:") || introDbId.startsWith("tt")) {
    const introSeason = episode?.imdbSeason ?? episode?.season;
    const introEpisode = episode?.imdbEpisode ?? episode?.episode;
    const ep =
      introSeason != null && introEpisode != null
        ? { season: introSeason, episode: introEpisode }
        : undefined;
    fetchIntroDbSegments(introDbId, ep, 0).catch(() => {});
    const tt = meta.id.startsWith("tt")
      ? meta.id
      : episode?.imdbId && episode.imdbId.startsWith("tt")
        ? episode.imdbId
        : resolvedExternalId && resolvedExternalId.startsWith("tt")
          ? resolvedExternalId
          : null;
    if (tt && ep) fetchIntroDbAppSegments(tt, ep).catch(() => {});
  }
}
