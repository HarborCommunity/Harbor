import type { Meta } from "@/lib/cinemeta";
import type { AwardCategory } from "@/lib/awards-catalog";
import { bundledAwardsVersion, readAwardHistory } from "@/lib/awards-history";
import { tmdbSearchMovie } from "@/lib/providers/tmdb";
import type { AwardType } from "@/lib/providers/wikidata";
import { HARBOR_API_BASE } from "@/lib/config/endpoints";
import { safeFetch } from "@/lib/safe-fetch";

const CACHE_KEY = "harbor.discover.awards.v1";
const MAX_TITLES = 150;
const PER_PAGE = 24;
const BATCH = 12;
const FEWEST_KEPT = 20;
const AGAIN_AFTER_MS = 60 * 1000;

const SOURCES: Array<[AwardType, AwardCategory]> = [
  ["oscar", { key: "best_picture", name: "Best Picture" }],
  ["oscar", { key: "best_director", name: "Best Director" }],
  ["oscar", { key: "best_international_feature", name: "Best International Feature" }],
  ["oscar", { key: "best_animated_feature", name: "Best Animated Feature" }],
  ["bafta", { key: "best_film", name: "Best Film" }],
  ["bafta", { key: "best_director", name: "Best Director" }],
  ["cannes", { key: "palme_dor", name: "Palme d'Or" }],
  ["golden_globe", { key: "best_picture_drama", name: "Best Drama" }],
  ["golden_globe", { key: "best_picture_musical_comedy", name: "Best Musical or Comedy" }],
  ["critics_choice", { key: "best_picture", name: "Best Picture" }],
  ["venice", { key: "golden_lion", name: "Golden Lion" }],
];

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function winnerTitles(): Array<{ title: string; year: number }> {
  const byKey = new Map<string, { title: string; year: number }>();
  for (const [award, cat] of SOURCES) {
    for (const group of readAwardHistory(award, [cat])) {
      for (const e of group.entries) {
        const k = normTitle(e.workTitle);
        if (!k) continue;
        const prev = byKey.get(k);
        if (!prev || e.year > prev.year) byKey.set(k, { title: e.workTitle, year: e.year });
      }
    }
  }
  return [...byKey.values()].sort((a, b) => b.year - a.year).slice(0, MAX_TITLES);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += limit) {
    out.push(...(await Promise.all(items.slice(i, i + limit).map(fn))));
  }
  return out;
}

function readCache(): Meta[] | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as Meta[]) : null;
  } catch {
    return null;
  }
}

let memo: Meta[] | null = null;
let memoUntil = Number.POSITIVE_INFINITY;
let inflight: Promise<Meta[]> | null = null;

async function resolveAll(tmdbKey: string): Promise<Meta[]> {
  if (memo && Date.now() < memoUntil) return memo;
  const cached = readCache();
  if (cached) {
    memo = cached;
    return cached;
  }
  // The award table can arrive after the app has started (awards-history-eager). Until then no
  // winner is known, and an empty list kept as the answer would last until the next start.
  if (bundledAwardsVersion() === 0) return [];
  if (inflight) return inflight;
  inflight = (async () => {
    const titles = winnerTitles();
    const hits = await mapLimit(titles, BATCH, (t) => tmdbSearchMovie(tmdbKey, t.title, t.year));
    const seen = new Set<string>();
    const metas: Meta[] = [];
    for (const m of hits) {
      if (!m || !m.poster || seen.has(m.id)) continue;
      seen.add(m.id);
      metas.push(m);
    }
    memo = metas;
    // So few of 150 titles means that TMDB did not answer.
    memoUntil = Number.POSITIVE_INFINITY;
    if (metas.length < FEWEST_KEPT) memoUntil = Date.now() + AGAIN_AFTER_MS;
    else {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(metas));
      } catch {}
    }
    return metas;
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

const HOSTED_URL = `${HARBOR_API_BASE}/feed/award-winners.json`;
let hostedMemo: Meta[] | null = null;
let hostedAgainAt = 0;
let hostedInflight: Promise<Meta[] | null> | null = null;

async function fetchHosted(): Promise<Meta[] | null> {
  const res = await safeFetch(HOSTED_URL);
  if (!res.ok) return null;
  const arr = (await res.json()) as unknown;
  return Array.isArray(arr) && arr.length >= FEWEST_KEPT ? (arr as Meta[]) : null;
}

async function resolveHosted(): Promise<Meta[] | null> {
  if (hostedMemo || Date.now() < hostedAgainAt) return hostedMemo;
  hostedInflight ??= fetchHosted()
    .catch(() => null)
    .then((metas) => {
      hostedMemo = metas;
      if (!metas) hostedAgainAt = Date.now() + AGAIN_AFTER_MS;
      hostedInflight = null;
      return metas;
    });
  return hostedInflight;
}

export async function fetchAwardWinners(tmdbKey: string, page = 1): Promise<Meta[]> {
  const hosted = await resolveHosted();
  const all = hosted ?? (tmdbKey ? await resolveAll(tmdbKey) : []);
  const start = (page - 1) * PER_PAGE;
  return all.slice(start, start + PER_PAGE);
}
