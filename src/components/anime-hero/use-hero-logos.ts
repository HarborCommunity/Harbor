import { useEffect, useRef, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { resolveLogo } from "@/lib/logo";
import { animeArtworkKind } from "@/lib/providers/anime-format";
import { staticHeroArt } from "@/lib/providers/anime-hero-art-static";
import { imageLangParam } from "@/lib/providers/tmdb/tmdb-image-lang";

const CACHE_KEY = "harbor.anime.herologos.v7";
const POS_TTL = 30 * 24 * 60 * 60 * 1000;
const NEG_TTL = 24 * 60 * 60 * 1000;
const CAP = 300;
const CONCURRENCY = 4;

/** `bare`: no logo was found, and there was no TMDB key to look with. */
type Entry = { u: string | null; t: number; bare?: true };

function load(): Record<string, Entry> {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") as {
      v?: number;
      map?: Record<string, Entry>;
    };
    if (raw.v !== 7 || !raw.map) return {};
    const now = Date.now();
    const out: Record<string, Entry> = {};
    for (const [id, e] of Object.entries(raw.map)) {
      if (now - e.t < (e.u ? POS_TTL : NEG_TTL)) out[id] = e;
    }
    return out;
  } catch {
    return {};
  }
}

function persist(map: Record<string, Entry>) {
  const entries = Object.entries(map);
  const trimmed =
    entries.length > CAP
      ? Object.fromEntries(entries.sort((a, b) => b[1].t - a[1].t).slice(0, CAP))
      : map;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ v: 7, map: trimmed }));
  } catch {
    /* ignore */
  }
}

type LogoSettings = { tmdbKey: string; fanartKey: string };

export function useHeroLogos(slides: Meta[], settings: LogoSettings): Record<string, string> {
  const [cache, setCache] = useState<Record<string, Entry>>(load);
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const triedRef = useRef<Set<string>>(new Set());
  const { tmdbKey } = settings;
  const languageKey = imageLangParam();

  useEffect(() => {
    const keyOf = (m: Meta) => `${m.id}::${languageKey}`;
    const tryOf = (m: Meta) => `${keyOf(m)}::${tmdbKey ? "k" : "n"}`;
    const pending = slides.filter((m) => {
      const known = cacheRef.current[keyOf(m)];
      return (!known || (known.bare && tmdbKey)) && !triedRef.current.has(tryOf(m));
    });
    if (pending.length === 0) return;
    for (const m of pending) triedRef.current.add(tryOf(m));
    let movedOn = false;
    const queue = [...pending];
    const runNext = async (): Promise<void> => {
      while (!movedOn) {
        const m = queue.shift();
        if (!m) return;
        const resolved = await resolveLogo(tmdbKey, m, { preferOwn: true }).catch(() => undefined);
        const url =
          resolved ?? (await staticHeroArt(m.id, animeArtworkKind(m)).catch(() => undefined))?.logo;
        // Also when the slides have moved on: this title is not asked for again.
        setCache((prev) => {
          // A lookup without the key can end after the one with it.
          if (!url && !tmdbKey && prev[keyOf(m)]) return prev;
          const entry: Entry = { u: url ?? null, t: Date.now() };
          if (!url && !tmdbKey) entry.bare = true;
          const next = { ...prev, [keyOf(m)]: entry };
          persist(next);
          return next;
        });
      }
    };
    void Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, runNext));
    return () => {
      movedOn = true;
      for (const m of queue) triedRef.current.delete(tryOf(m));
    };
  }, [slides, tmdbKey, languageKey]);

  const out: Record<string, string> = {};
  for (const m of slides) {
    const entry = cache[`${m.id}::${languageKey}`];
    if (entry?.u) out[m.id] = entry.u;
  }
  return out;
}
