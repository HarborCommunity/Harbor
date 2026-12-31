import { safeFetch as fetch } from "@/lib/safe-fetch";
import type { Settings } from "@/lib/settings";
import type { SkipKind, SkipSegment } from "./types";
import { failureCooldownMs, warnProviderFailure } from "./provider-log";

type RawSpan = { start_ms: number | null; end_ms: number | null };

type RawResponse = {
  tvdb_id?: number;
  type?: string;
  intro?: RawSpan[];
  recap?: RawSpan[];
  credits?: RawSpan[];
  preview?: RawSpan[];
};

type TheIntroDbKeyed = { theIntroDbKey?: string };

const cache = new Map<string, RawResponse | null>();
const inflight = new Map<string, Promise<RawResponse | null>>();

let coolingUntil = 0;

let apiKey = "";
let epoch = 0;

export function readTheIntroDbKey(settings: Settings): string {
  const raw = (settings as Settings & TheIntroDbKeyed).theIntroDbKey;
  return typeof raw === "string" ? raw.trim() : "";
}

export function theIntroDbKeyPatch(value: string): Partial<Settings> {
  return { theIntroDbKey: value.trim() } as Partial<Settings> & TheIntroDbKeyed;
}

export function setTheIntroDbApiKey(key: string): void {
  const next = key.trim();
  if (next === apiKey) return;
  apiKey = next;
  epoch += 1;
  cache.clear();
  inflight.clear();
  coolingUntil = 0;
}

const ANIME_QUERY = /^(mal|anilist|anidb)_id=/;

/** Whether a refusal is about this title alone, so TheIntroDB can still be asked for others. */
async function isAboutTitle(res: Response, query: string): Promise<boolean> {
  if (res.status === 404) return true;
  // Such as an episode number that the anime does not have.
  if (res.status === 400) return ANIME_QUERY.test(query);
  // Its answer for an IMDb id of some anime that it only knows by the anime's own id.
  return /resolve episode mapping/i.test(await res.text().catch(() => ""));
}

type MediaId = { tmdb?: string; imdb?: string; anime?: [site: string, id: string] };

function pickId(metaId: string): MediaId | null {
  if (metaId.startsWith("tmdb:movie:")) return { tmdb: metaId.slice("tmdb:movie:".length) };
  if (metaId.startsWith("tmdb:tv:")) return { tmdb: metaId.slice("tmdb:tv:".length) };
  if (metaId.startsWith("tt")) return { imdb: metaId };
  const anime = /^(mal|anilist|anidb):(\d+)$/.exec(metaId);
  if (anime) return { anime: [anime[1], anime[2]] };
  return null;
}

function spanToSegment(span: RawSpan, kind: SkipKind, durationSec: number): SkipSegment | null {
  const startMs = span.start_ms ?? 0;
  const endMs = span.end_ms ?? (durationSec > 0 ? Math.round(durationSec * 1000) : null);
  if (endMs == null) return null;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  if (endMs <= startMs) return null;
  return {
    kind,
    startSec: startMs / 1000,
    endSec: endMs / 1000,
    source: "introdb",
  };
}

async function fetchRaw(cacheKey: string): Promise<RawResponse | null> {
  const hit = cache.get(cacheKey);
  if (hit !== undefined) return hit;
  if (Date.now() < coolingUntil) return null;
  const pending = inflight.get(cacheKey);
  if (pending) return pending;
  const gen = epoch;
  const key = apiKey;
  const p = (async () => {
    const res = await fetch(
      `https://api.theintrodb.org/v4/media?${cacheKey}`,
      key ? { headers: { Authorization: `Bearer ${key}` } } : undefined,
    );
    if (!res.ok) {
      if (await isAboutTitle(res, cacheKey)) {
        if (gen === epoch) cache.set(cacheKey, null);
      } else {
        if (gen === epoch) coolingUntil = Date.now() + failureCooldownMs(res.status);
        warnProviderFailure("theintrodb", res.status, cacheKey);
      }
      return null;
    }
    const json = (await res.json()) as RawResponse;
    if (gen === epoch) cache.set(cacheKey, json);
    return json;
  })()
    .catch(() => null)
    .finally(() => {
      if (gen === epoch) inflight.delete(cacheKey);
    });
  inflight.set(cacheKey, p);
  return p;
}

export async function fetchIntroDbSegments(
  metaId: string,
  episode: { season: number; episode: number } | undefined,
  durationSec: number,
): Promise<SkipSegment[]> {
  const ids = pickId(metaId);
  if (!ids) return [];

  const params = new URLSearchParams();
  if (ids.tmdb) params.set("tmdb_id", ids.tmdb);
  else if (ids.imdb) params.set("imdb_id", ids.imdb);
  else if (ids.anime) params.set(`${ids.anime[0]}_id`, ids.anime[1]);
  if (episode) {
    // An anime id names one season already, so a season with it is refused.
    if (!ids.anime) params.set("season", String(episode.season));
    params.set("episode", String(episode.episode));
  }
  if (Number.isFinite(durationSec) && durationSec > 0) {
    params.set("duration_ms", String(Math.round(durationSec * 1000)));
  }

  const json = await fetchRaw(params.toString());
  if (!json) return [];
  const out: SkipSegment[] = [];
  const collect = (spans: RawSpan[] | undefined, kind: SkipKind) => {
    if (!spans) return;
    for (const s of spans) {
      const seg = spanToSegment(s, kind, durationSec);
      if (seg) out.push(seg);
    }
  };
  collect(json.intro, "intro");
  collect(json.recap, "recap");
  collect(json.credits, "outro");
  collect(json.preview, "outro");
  out.sort((a, b) => a.startSec - b.startSec);
  return out;
}
