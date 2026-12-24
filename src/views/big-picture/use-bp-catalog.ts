import { useEffect, useMemo, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import type { HomeRow } from "@/views/home/home-types";
import {
  buildCinemetaRows,
  buildTmdbRows,
  isStreamingServiceRow,
  mergeRows,
} from "@/views/home/home-rows";
import { isAnimeRow } from "@/views/anime";
import { loadAddonRows } from "@/lib/addons";
import { applyHomeRowCustomization } from "@/lib/home-customization";
import { bpHomeCacheLoad, bpHomeCacheSave } from "./bp-home-cache";
import { useBpExtraRows } from "./use-bp-extra-rows";
import { useBpTop10Base } from "./bp-top10-feed";
import { useAuth } from "@/lib/auth";
import { useSettings } from "@/lib/settings";
import { useHideAnimeRows } from "@/lib/anime-hide";
import { recentFailures } from "@/lib/recent-failures";

export type BpCatalog = { rows: HomeRow[]; hero: Meta[]; loading: boolean; failed: boolean };

type Built = { rows: HomeRow[]; hero: Meta[] };

const EMPTY: Built = { rows: [], hero: [] };
const NO_METAS: Meta[] = [];
/** The keys of Homes that miss something, for as long as they are kept before a new try. */
const partial = recentFailures();
/**
 * A Home that is not `whole` is drawn once more while it is rebuilt.
 * `own` counts its rows without the add-ons', `standIn` is one from Cinemeta in place of TMDB's.
 */
type Kept = { key: string; built: Built; own: number; standIn: boolean; whole: boolean };
let cache: Kept | null = null;

export function useBpCatalog(): BpCatalog {
  const { authKey } = useAuth();
  const { settings } = useSettings();
  const extra = useBpExtraRows();

  const key = [
    settings.tmdbKey ? "tmdb" : "cinemeta",
    settings.homeMode ?? "",
    settings.region ?? "",
    settings.homeShowAllAddonRows ? "all" : "dedup",
    authKey ? "auth" : "anon",
  ].join(":");

  const primed = cache?.key === key ? cache.built : null;
  const [built, setBuilt] = useState<Built>(primed ?? EMPTY);
  const [loading, setLoading] = useState(!primed);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const held = cache?.key === key ? cache : null;
    if (held) {
      setBuilt(held.built);
      setLoading(false);
      if (held.whole || partial.has(key)) return;
    }
    let alive = true;
    let live = !!held;
    let drawn = !!held;
    if (!held) setLoading(true);
    setFailed(false);

    // Last session's shelves, drawn while this session's are still in flight.
    // A television kills the process between sessions, so the module cache
    // above is always cold on the boot that matters and the viewer used to
    // watch an empty screen for twenty seconds. Never allowed to land on top
    // of a live build that already finished.
    void bpHomeCacheLoad(key).then((snap) => {
      if (!alive || live || !snap) return;
      drawn = true;
      setBuilt(snap);
      setLoading(false);
    });

    (async () => {
      try {
        const classic = settings.homeMode === "classic";
        const fromTmdb = !classic && !!settings.tmdbKey;
        const nothing: Built & { failed: number; missing?: number } = { ...EMPTY, failed: 1 };
        let base = nothing;
        if (fromTmdb) base = await buildTmdbRows(settings).catch(() => nothing);
        const fellBack = fromTmdb && base.rows.length === 0;
        if (base.rows.length === 0) base = await buildCinemetaRows().catch(() => nothing);
        if (!alive) return;

        // A row that is empty at the second try as well is taken for empty.
        let whole = !fellBack && base.failed === 0 && (!base.missing || !!held);
        const keep = (next: Built) => {
          live = true;
          if (whole) partial.answered(key);
          else partial.add(key);
          cache = { key, built: next, own: base.rows.length, standIn: fellBack, whole };
          setBuilt(next);
          void bpHomeCacheSave(key, next);
        };
        const merged = { rows: mergeRows(base.rows, []), hero: base.hero };
        const empty = merged.rows.length === 0;
        if (empty && !drawn) setBuilt(EMPTY);
        else if (!empty && !held) keep(merged);
        setFailed(empty);
        setLoading(false);

        // What is on screen is worth more than a poorer Home, or one without its add-ons.
        const poorer =
          held &&
          (empty ||
            (fellBack && !held.standIn) ||
            (fellBack === held.standIn && base.rows.length < held.own));
        const dedup = classic ? false : !settings.homeShowAllAddonRows;
        const addons = poorer ? null : await loadAddonRows(authKey, { dedup }).catch(() => null);
        if (!alive) return;
        if (held && !addons) {
          partial.add(key);
          return;
        }
        whole &&= !!addons;
        const usable = classic
          ? (addons ?? [])
          : (addons ?? []).filter((a) => !isAnimeRow(a) && !isStreamingServiceRow(a.name));
        const withAddons = { rows: mergeRows(base.rows, usable, { dedup }), hero: base.hero };
        if (!empty) keep(withAddons);
        else if (!drawn && usable.length > 0) {
          live = true;
          setBuilt(withAddons);
        }
      } catch {
        if (alive) {
          setFailed(true);
          setLoading(false);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [key, authKey]);

  const ordered = useMemo(() => {
    const seen = new Set<string>();
    const all: HomeRow[] = [];
    for (const row of [...extra.before, ...built.rows, ...extra.after]) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      all.push(row);
    }
    return applyHomeRowCustomization(all, settings.homeRows, false);
  }, [extra.before, extra.after, built.rows, settings.homeRows]);

  const rows = useHideAnimeRows(ordered);
  // Desktop takes its top ten off the first home row (views/home.tsx). Nothing in
  // the TV shell ever did, so isTop10 was permanently false and the top-ten mark
  // could not appear on Home however the user had it set. Keyed on the ids so a
  // late addon merge does not hand the store a new array of the same titles.
  const lead = rows[0]?.metas.slice(0, 10) ?? NO_METAS;
  const leadKey = lead.map((m) => m.id).join("|");
  const top10 = useMemo(() => lead, [leadKey]);
  useBpTop10Base(top10);

  return { rows, hero: built.hero, loading, failed };
}
