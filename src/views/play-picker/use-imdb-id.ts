import { useEffect, useState } from "react";
import type { Addon } from "@/lib/addons";
import { cinemetaEnabled, isAddonNativeMeta, narrowMediaType, type Meta } from "@/lib/cinemeta";
import { animeKitsuMeta } from "@/lib/providers/anime-kitsu-addon";
import { externalToKitsu, kitsuToImdb } from "@/lib/providers/anime-mapping";
import { tmdbImdbId } from "@/lib/providers/tmdb";
import {
  findImdbByTitle,
  isAdultTitle,
  namedImdbId,
  needsImdbId,
  releaseOf,
  titleLookupNeeded,
} from "@/lib/streams/title-imdb-lookup";
import type { PlayEpisode } from "@/lib/view";

/** `pending` is true while the search has to wait for a lookup by name, or for the addons that decide on it. */
export type ResolvedImdb = {
  id: string | null;
  verified: boolean;
  settled: boolean;
  pending: boolean;
};

const UNRESOLVED: ResolvedImdb = { id: null, verified: false, settled: false, pending: false };
const NOT_FOUND: ResolvedImdb = { id: null, verified: false, settled: true, pending: false };
const SEARCHING: ResolvedImdb = { id: null, verified: false, settled: false, pending: true };

/** Only a view that passes `addons` has a title looked up by name. */
export function useImdbId(
  meta: Meta,
  tmdbKey: string | undefined,
  options?: { enabled?: boolean; addons?: Addon[] | null; episode?: PlayEpisode },
): ResolvedImdb {
  const enabled = options?.enabled ?? true;
  const addons = options?.addons;
  const requestKey = JSON.stringify([meta.id, meta.type, meta.addonOrigin?.id, tmdbKey]);
  const [resolved, setResolved] = useState<{ key: string; value: ResolvedImdb }>({
    key: "",
    value: UNRESOLVED,
  });
  const [titleMatch, setTitleMatch] = useState<{ key: string; id: string | null } | null>(null);
  const byTitle = enabled && !!addons && titleLookupNeeded(meta, addons, options?.episode);
  const release = byTitle ? releaseOf(meta) : undefined;
  const titleKey = byTitle ? JSON.stringify([meta.id, meta.type, meta.name, release]) : null;
  useEffect(() => {
    if (titleKey === null) return;
    let cancelled = false;
    void findImdbByTitle(narrowMediaType(meta.type), meta.name, release).then((id) => {
      if (!cancelled) setTitleMatch({ key: titleKey, id });
    });
    return () => {
      cancelled = true;
    };
  }, [titleKey, meta.type, meta.name, release]);
  // Only the addons tell whether the one that listed the title is an adult one.
  const waitsForAddons = addons === null && !!meta.addonOrigin;
  const keepsName = addons === undefined || isAdultTitle(meta, addons ?? []);
  // Such a title can open from a link, with its name still on the way.
  const isNameless = meta.id.startsWith("tmdb:") && !String(meta.name ?? "").trim();
  useEffect(() => {
    if (!enabled) {
      setResolved({ key: requestKey, value: UNRESOLVED });
      return;
    }
    let cancelled = false;
    // A new title or a re-enabled lookup must not expose an earlier result.
    setResolved((now) =>
      now.key === requestKey && (now.value.id || now.value.pending)
        ? now
        : { key: requestKey, value: UNRESOLVED },
    );
    const set = (r: Pick<ResolvedImdb, "id" | "verified">) => {
      if (cancelled) return;
      const { id, verified } = r;
      setResolved({ key: requestKey, value: { id, verified, settled: true, pending: false } });
    };
    if (meta.id.startsWith("tt")) {
      set({ id: meta.id, verified: true });
      return;
    }
    const extMatch = meta.id.match(/^(kitsu|mal|anilist|anidb):(\d+)$/);
    if (extMatch) {
      (async () => {
        const source = extMatch[1] === "mal" ? "myanimelist" : extMatch[1];
        const rawId = parseInt(extMatch[2], 10);
        let kitsuId = source === "kitsu" ? rawId : null;
        if (source !== "kitsu" && Number.isFinite(rawId)) {
          kitsuId = await externalToKitsu(source, rawId).catch(() => null);
        }

        if (kitsuId && Number.isFinite(kitsuId)) {
          const addonRes = await animeKitsuMeta(`kitsu:${kitsuId}`).catch(() => null);
          if (addonRes?.imdb_id) {
            set({ id: addonRes.imdb_id, verified: true });
            return;
          }
          const fromXml = await kitsuToImdb(kitsuId).catch(() => null);
          set(fromXml ? { id: fromXml, verified: true } : NOT_FOUND);
          return;
        }
        set(NOT_FOUND);
      })();
      return () => {
        cancelled = true;
      };
    }
    if (isAddonNativeMeta(meta)) {
      set(NOT_FOUND);
      return;
    }
    (async () => {
      if (tmdbKey) {
        const id = await tmdbImdbId(tmdbKey, meta.id).catch(() => null);
        if (id) {
          set({ id, verified: true });
          return;
        }
      }
      const named = namedImdbId(meta);
      if (named) {
        set({ id: named, verified: true });
        return;
      }
      if (waitsForAddons) {
        if (!cancelled)
          setResolved((now) => (now.value.id ? now : { key: requestKey, value: SEARCHING }));
        return;
      }
      const type = narrowMediaType(meta.type);
      const loose = meta.id.startsWith("tmdb:");
      if (keepsName || (!loose && !cinemetaEnabled())) {
        set(NOT_FOUND);
        return;
      }
      const id = await findImdbByTitle(type, meta.name, releaseOf(meta), loose);
      set(id ? { id, verified: false } : NOT_FOUND);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    meta.id,
    meta.type,
    meta.addonOrigin?.id,
    tmdbKey,
    enabled,
    requestKey,
    isNameless,
    waitsForAddons,
    keepsName,
  ]);
  if (enabled && addons && needsImdbId(meta, addons, options?.episode)) {
    const id = namedImdbId(meta);
    if (id) return { id, verified: true, settled: true, pending: false };
  }
  if (titleKey !== null) {
    if (titleMatch?.key !== titleKey) return SEARCHING;
    return { id: titleMatch.id, verified: false, settled: true, pending: false };
  }
  return enabled && resolved.key === requestKey ? resolved.value : UNRESOLVED;
}
