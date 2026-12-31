import { safeFetch as fetch } from "@/lib/safe-fetch";
import type { SkipKind, SkipSegment } from "./types";
import { failureCooldownMs, warnProviderFailure } from "./provider-log";

type RawSeg = {
  start_ms?: number | null;
  end_ms?: number | null;
  match?: string;
  confidence?: number;
  adjusted?: boolean;
  offset_ms?: number;
};

type RawResponse = {
  segments?: {
    intro?: RawSeg | null;
    recap?: RawSeg | null;
    outro?: RawSeg | null;
    preview?: RawSeg | null;
  };
};

const cache = new Map<string, { segments: SkipSegment[]; creditsSec?: number }>();
const inflight = new Map<string, Promise<SkipSegment[]>>();

let coolingUntil = 0;

export function toSegment(raw: RawSeg | null | undefined, kind: SkipKind): SkipSegment | null {
  if (!raw) return null;
  if (raw.match === "out-of-range") return null;
  if (typeof raw.confidence === "number" && raw.confidence < 0.35) return null;
  // SkipDB blames a duration mismatch on the file's start, but WEBRips usually differ at the end.
  const shift = raw.adjusted === true && typeof raw.offset_ms === "number" ? raw.offset_ms : 0;
  const start = typeof raw.start_ms === "number" ? raw.start_ms - shift : raw.start_ms;
  const end = typeof raw.end_ms === "number" ? raw.end_ms - shift : raw.end_ms;
  if (typeof start !== "number" || typeof end !== "number" || end <= start) return null;
  return { kind, startSec: start / 1000, endSec: end / 1000, source: "skipdb" };
}

function lookupKey(
  imdbId: string,
  episode: { season: number; episode: number } | undefined,
  durationSec: number,
) {
  const params = new URLSearchParams();
  params.set("imdb_id", imdbId);
  if (episode) {
    params.set("season", String(episode.season));
    params.set("episode", String(episode.episode));
  }
  if (durationSec > 0) params.set("duration", String(Math.round(durationSec)));
  return params.toString();
}

/** Only reuse a matching movie lookup already made for the skip button. */
export function cachedMovieCreditsSec(imdbId: string, durationSec: number): number | undefined {
  if (!imdbId.startsWith("tt") || !(durationSec > 0)) return;
  return cache.get(lookupKey(imdbId, undefined, durationSec))?.creditsSec;
}

export function fetchSkipDbSegments(
  imdbId: string,
  episode: { season: number; episode: number } | undefined,
  durationSec: number,
): Promise<SkipSegment[]> {
  const key = lookupKey(imdbId, episode, durationSec);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit.segments);
  if (Date.now() < coolingUntil) return Promise.resolve([]);
  const pending = inflight.get(key);
  if (pending) return pending;
  const p = (async () => {
    const res = await fetch(`https://api.skipdb.tv/api/segments?${key}`);
    if (!res.ok) {
      if (res.status === 404) {
        cache.set(key, { segments: [] });
      } else {
        coolingUntil = Date.now() + failureCooldownMs(res.status);
        warnProviderFailure("skipdb", res.status, key);
      }
      return [];
    }
    const json = (await res.json()) as RawResponse;
    const s = json.segments;
    const out: SkipSegment[] = [];
    const add = (raw: RawSeg | null | undefined, kind: SkipKind) => {
      const seg = toSegment(raw, kind);
      if (seg) out.push(seg);
      return seg;
    };
    add(s?.intro, "intro");
    add(s?.recap, "recap");
    const outro = add(s?.outro, "outro");
    add(s?.preview, "outro");
    out.sort((a, b) => a.startSec - b.startSec);
    // Previews use the same button but may follow a scene after the credits.
    const creditsSec =
      !episode && outro && Math.abs(outro.endSec - durationSec) <= 5 ? outro.startSec : undefined;
    cache.set(key, { segments: out, creditsSec });
    return out;
  })()
    .catch((): SkipSegment[] => [])
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, p);
  return p;
}
