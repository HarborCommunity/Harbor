import { activeProfileId } from "@/lib/active-profile-id";
import { fetchWatchedKeySet } from "@/lib/trakt/history";
import { fetchWatchedHistory } from "@/lib/simkl/history";

const STORAGE_PREFIX = "harbor.feed.external-watched.v2.";
/** v1 was one list for all profiles. */
const SHARED_KEY = "harbor.feed.external-watched.v1";

let cache: { profile: string; ids: Set<string> } | null = null;
let inflight: { profile: string; run: Promise<void> } | null = null;
const listeners = new Set<() => void>();

function load(): Set<string> {
  const profile = activeProfileId();
  if (cache?.profile === profile) return cache.ids;
  let ids = new Set<string>();
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + profile);
    if (raw) ids = new Set(JSON.parse(raw) as string[]);
  } catch {}
  cache = { profile, ids };
  return ids;
}

if (typeof window !== "undefined") {
  try {
    localStorage.removeItem(SHARED_KEY);
  } catch {}
  window.addEventListener("harbor:active-profile-changed", () => listeners.forEach((l) => l()));
}

export function externalWatchedIds(): Set<string> {
  return load();
}

export function subscribeExternalWatched(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function addImdb(out: Set<string>, id?: string | null) {
  if (id && id.startsWith("tt")) out.add(id);
}
function addMovie(out: Set<string>, id?: number | string | null) {
  if (id != null && id !== "") out.add(`tmdb:movie:${id}`);
}
function addTv(out: Set<string>, id?: number | string | null) {
  if (id != null && id !== "") out.add(`tmdb:tv:${id}`);
}

function fromTrakt(out: Set<string>, keys: Set<string>) {
  for (const key of keys) {
    const parts = key.split(":");
    const movie = parts.length === 2;
    if (parts[0] === "imdb") addImdb(out, parts[1]);
    else if (parts[0] === "tmdb") (movie ? addMovie : addTv)(out, parts[1]);
  }
}

export function prewarmExternalWatched(): Promise<void> {
  const profile = activeProfileId();
  if (inflight?.profile === profile) return inflight.run;
  const run = (async () => {
    const [traktKeys, simkl] = await Promise.all([
      fetchWatchedKeySet().catch(() => new Set<string>()),
      fetchWatchedHistory(400).catch(() => []),
    ]);
    if (activeProfileId() !== profile) return;
    const out = new Set<string>(load());
    fromTrakt(out, traktKeys);
    for (const it of simkl) {
      addImdb(out, it.imdb);
      addImdb(out, it.showImdb);
      if (it.type === "movie") addMovie(out, it.tmdb);
      addTv(out, it.showTmdb);
    }
    cache = { profile, ids: out };
    try {
      localStorage.setItem(STORAGE_PREFIX + profile, JSON.stringify([...out]));
    } catch {}
    listeners.forEach((l) => l());
  })().finally(() => {
    if (inflight?.run === run) inflight = null;
  });
  inflight = { profile, run };
  return run;
}
