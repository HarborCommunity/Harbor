import { readResumeEntry, saveResumeBatch } from "@/lib/resume";
import { cwProfileScope, privateCwProfileId } from "@/lib/cw-profile";
import { episodeFromVideoId, libraryGetOne, type LibraryItem } from "@/lib/stremio";
import {
  canRecoverMoviePosition,
  movieFinished,
  movieResumeFromLibrary,
} from "@/lib/player/movie-resume";

const EPISODE_RESTART_THRESHOLD = 0.85;
const REMOTE_CACHE_TTL_MS = 30_000;
const MAX_CACHE_KEYS_PER_ACCOUNT = 24;
// A stored local resume is enough to start playback. A cold Stremio lookup
// should not hold the media open; a warm lookup still wins inside this budget.
const LOCAL_RESUME_REMOTE_BUDGET_MS = 500;
// Starting over can overwrite a newer rewatch from another device.
const FINISHED_MOVIE_REMOTE_BUDGET_MS = 3_000;

type ResumeIdentity = {
  metaId: string;
  authKey: string | null;
  imdbId: string | null;
  imdbVerified: boolean;
};

type ResolveStartArgs = ResumeIdentity & {
  season: number | undefined;
  episode: number | undefined;
  openingVid: string | null;
  finishRatio?: number;
  movieRuntimeMs?: number;
};

type RemoteEntry = {
  at: number;
  promise: Promise<LibraryItem | null>;
  settled: boolean;
};

const remoteByAccount = new Map<string, Map<string, RemoteEntry>>();

function lookupIds(identity: ResumeIdentity): string[] {
  const out: string[] = [];
  if (identity.metaId.startsWith("tt")) out.push(identity.metaId);
  else if (identity.imdbVerified && identity.imdbId?.startsWith("tt")) {
    out.push(identity.imdbId, identity.metaId);
  } else {
    out.push(identity.metaId);
  }
  return [...new Set(out)];
}

export function resumeLibraryGetOne(
  authKey: string,
  id: string,
  refresh = false,
): Promise<LibraryItem | null> {
  let account = remoteByAccount.get(authKey);
  if (!account) {
    account = new Map();
    remoteByAccount.set(authKey, account);
  }
  const now = Date.now();
  const cached = account.get(id);
  if (cached && (!cached.settled || (!refresh && now - cached.at < REMOTE_CACHE_TTL_MS))) {
    return cached.promise;
  }
  const entry: RemoteEntry = {
    at: now,
    promise: Promise.resolve(null),
    settled: false,
  };
  entry.promise = libraryGetOne(authKey, id)
    .catch(() => null)
    .finally(() => {
      entry.at = Date.now();
      entry.settled = true;
    });
  account.set(id, entry);
  while (account.size > MAX_CACHE_KEYS_PER_ACCOUNT) {
    const oldest = account.keys().next().value as string | undefined;
    if (!oldest) break;
    account.delete(oldest);
  }
  return entry.promise;
}

export function isResumeStartReady(identity: ResumeIdentity): boolean {
  if (privateCwProfileId()) return true;
  if (!identity.authKey) return true;
  const account = remoteByAccount.get(identity.authKey);
  if (!account) return false;
  const now = Date.now();
  return lookupIds(identity).every((id) => {
    const entry = account.get(id);
    return !!entry && entry.settled && now - entry.at < REMOTE_CACHE_TTL_MS;
  });
}

function remoteItems(identity: ResumeIdentity): Promise<Array<LibraryItem | null>> {
  if (!identity.authKey) return Promise.resolve([]);
  return Promise.all(lookupIds(identity).map((id) => resumeLibraryGetOne(identity.authKey!, id)));
}

export function prefetchResumeStart(identity: ResumeIdentity): void {
  if (privateCwProfileId()) return;
  if (!identity.authKey) return;
  void remoteItems(identity);
}

function remoteItemsWithin(
  promise: Promise<Array<LibraryItem | null>>,
  budgetMs: number,
): Promise<Array<LibraryItem | null> | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), budgetMs);
    promise.then(
      (items) => {
        clearTimeout(timer);
        resolve(items);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export async function resolveStartMs({
  metaId,
  season,
  episode,
  authKey,
  imdbId,
  imdbVerified,
  openingVid,
  finishRatio,
  movieRuntimeMs = 0,
}: ResolveStartArgs): Promise<{
  ms: number;
  fromRemote: boolean;
  finished: boolean;
  recoverSec?: number;
}> {
  const localEntry = readResumeEntry(metaId, season, episode);
  const local = localEntry?.ms ?? 0;
  const localPct = localEntry?.pct;
  const movie = season == null && episode == null;
  const viewer = cwProfileScope();
  const movieStart = (items: Array<LibraryItem | null> = []) => {
    // A verified IMDb id and the id that opened the movie can each have a place.
    let entry = localEntry;
    for (const item of items) entry = movieResumeFromLibrary(item, entry);
    if (!entry) return { ms: 0, fromRemote: false, finished: false };
    if (entry !== localEntry) saveResumeBatch([{ id: metaId, ...entry }], viewer.profileId);
    const fromRemote = entry !== localEntry && entry.t !== localEntry?.t;
    // An older account position can still tell us the length of a legacy local pause.
    const accountDuration = items.find((item) => (item?.state?.duration ?? 0) > 0)?.state?.duration;
    const duration = entry.durationMs || accountDuration || movieRuntimeMs;
    const ms = entry.ms > 0 && entry.pct != null && duration > 0 ? entry.pct * duration : entry.ms;
    const finished = movieFinished(entry, duration, finishRatio);
    const recoverSec = (entry.recoverMs ?? ms) / 1000;
    const recoverable = finished && canRecoverMoviePosition(recoverSec, duration / 1000);
    return { ms, fromRemote, finished, ...(recoverable ? { recoverSec } : {}) };
  };
  const localEpisode = { ms: local, fromRemote: false, finished: false };
  if (!authKey || viewer.private) return movie ? movieStart() : localEpisode;
  const lookup = remoteItems({ metaId, authKey, imdbId, imdbVerified });
  const restarting = movie && localEntry && movieFinished(localEntry, movieRuntimeMs, finishRatio);
  const remotes = restarting
    ? await remoteItemsWithin(lookup, FINISHED_MOVIE_REMOTE_BUDGET_MS)
    : local > 0
      ? await remoteItemsWithin(lookup, LOCAL_RESUME_REMOTE_BUDGET_MS)
      : await lookup;
  if (movie) return movieStart(remotes ?? []);

  const episodeThreshold = finishRatio ?? EPISODE_RESTART_THRESHOLD;
  if (!remotes) {
    return {
      ...localEpisode,
      finished: typeof localPct === "number" && localPct >= episodeThreshold,
    };
  }
  const isEpisode = typeof season === "number" && typeof episode === "number";
  const matchesEpisode = (item: LibraryItem | null) => {
    if (!item) return false;
    if (!isEpisode) return true;
    const vid = item.state?.video_id;
    if (openingVid && vid && vid === openingVid) return true;
    const fromVid = episodeFromVideoId(vid);
    const se = item.state?.season ?? fromVid?.season;
    const ep = item.state?.episode ?? fromVid?.episode;
    return se === season && ep === episode;
  };
  for (const remote of remotes) {
    if (!remote || !matchesEpisode(remote)) continue;
    const remoteMs = remote.state?.timeOffset ?? 0;
    if (remoteMs <= 0) continue;
    const remoteDuration = remote.state?.duration ?? 0;
    const effectiveLocal =
      typeof localPct === "number" && Number.isFinite(localPct) && remoteDuration > 0
        ? localPct * remoteDuration
        : local;
    const rawMtime = remote.state?.lastWatched ?? (remote as { _mtime?: unknown })._mtime;
    const remoteMtime =
      typeof rawMtime === "number" ? rawMtime : Date.parse(String(rawMtime ?? ""));
    const useRemote =
      !localEntry ||
      (Number.isFinite(remoteMtime) ? remoteMtime > localEntry.t : remoteMs >= effectiveLocal);
    // A historical watched flag must not erase a partial rewatch.
    const finishedAt = (ms: number) =>
      isEpisode && remoteDuration > 0 && ms / remoteDuration >= episodeThreshold;
    if (useRemote) {
      const t = Number.isFinite(remoteMtime) ? remoteMtime : undefined;
      saveResumeBatch([{ id: metaId, ms: remoteMs, season, episode, t }], viewer.profileId);
      return { ms: remoteMs, fromRemote: true, finished: finishedAt(remoteMs) };
    }
    return { ms: effectiveLocal, fromRemote: false, finished: finishedAt(effectiveLocal) };
  }
  return localEpisode;
}
