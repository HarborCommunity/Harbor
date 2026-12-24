import { useEffect, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useSettings } from "@/lib/settings";
import { tmdbDetails, type TmdbDetail } from "@/lib/providers/tmdb/tmdb-details";
import { recentFailures } from "@/lib/recent-failures";

const cache = new Map<string, TmdbDetail>();
const failures = recentFailures();
const DWELL_MS = 140;

const isSettled = (id: string) => cache.has(id) || failures.has(id);

function load(tmdbKey: string, meta: Meta): Promise<TmdbDetail | null> {
  return tmdbDetails(tmdbKey, meta)
    .catch(() => null)
    .then((detail) => {
      if (detail) cache.set(meta.id, detail);
      else failures.add(meta.id);
      return detail;
    });
}

// The untagged detail is one render stale the moment the meta flips, so a
// consumer that gates on it alone arms itself against the previous title.
export type BpEnrich = { id: string; detail: TmdbDetail | null; settled: boolean };

/**
 * What the dwell prefetch already fetched for this title, if anything.
 *
 * The spotlight enriches the focused card after a 140ms dwell and keeps the
 * result here. Opening that same card then called tmdbDetails again from
 * scratch, so Harbor paid for the prefetch and threw it away one keypress
 * later, and the detail page filled in its cast, ratings and tagline half a
 * second after it had already appeared. Reading the map costs nothing and the
 * miss path is unchanged.
 */
export function peekBpEnrich(id: string | undefined): TmdbDetail | null {
  return id ? (cache.get(id) ?? null) : null;
}

export async function warmBpEnrich(tmdbKey: string, meta: Meta | null): Promise<TmdbDetail | null> {
  const id = meta?.id;
  if (!tmdbKey || !meta || !id) return null;
  if (isSettled(id)) return cache.get(id) ?? null;
  return load(tmdbKey, meta);
}

export function useBpEnrichFor(meta: Meta | null, enabled = true): BpEnrich {
  const { settings } = useSettings();
  const id = meta?.id ?? "";
  const [state, setState] = useState<BpEnrich>(() => ({
    id,
    detail: cache.get(id) ?? null,
    settled: isSettled(id),
  }));

  useEffect(() => {
    if (!enabled || !meta || !settings.tmdbKey) {
      setState({ id, detail: null, settled: true });
      return;
    }
    if (isSettled(id)) {
      setState({ id, detail: cache.get(id) ?? null, settled: true });
      return;
    }
    setState({ id, detail: null, settled: false });
    let alive = true;
    const timer = window.setTimeout(() => {
      void load(settings.tmdbKey, meta).then((detail) => {
        if (alive) setState({ id, detail, settled: true });
      });
    }, DWELL_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [id, enabled, settings.tmdbKey]);

  return state;
}

export function useBpEnrich(meta: Meta | null, enabled = true): TmdbDetail | null {
  return useBpEnrichFor(meta, enabled).detail;
}
