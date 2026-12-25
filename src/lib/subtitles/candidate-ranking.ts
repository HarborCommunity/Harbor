import { isGeneratedLangLabel, langScore, normalizeLang } from "./language";
import {
  releaseAffinity,
  subtitleConfidenceRank,
  type StreamTags,
  type SubtitleMatchConfidence,
} from "./release-match";
import { streamTagsOf, type StreamHints } from "./stream-hints";
import type { SubResult } from "./types";

/** The file's tags, worked out once for all the rows of a search. */
const fileTags = new WeakMap<StreamHints, StreamTags>();
function fileTagsOf(hints: StreamHints): StreamTags {
  const known = fileTags.get(hints) ?? streamTagsOf(hints);
  fileTags.set(hints, known);
  return known;
}

function subtitleTexts({ release, title, url }: SubResult): string[] {
  return [release ?? "", title ?? "", url ?? ""];
}

export type StreamMatch = {
  score: number;
  reasons: string[];
  sourceRank: 1 | 2 | 3;
  exactHash: boolean;
  confidence: SubtitleMatchConfidence;
};

export function streamMatchDetail(result: SubResult, hints: StreamHints | undefined): StreamMatch {
  const exactHash = result.hash === "moviehash";
  if (!hints) {
    return exactHash
      ? { score: 200, reasons: ["exact file match"], sourceRank: 1, exactHash, confidence: "exact" }
      : { score: 0, reasons: [], sourceRank: 1, exactHash, confidence: "low" };
  }
  const { score, reasons, sourceRank, confidence } = releaseAffinity(
    fileTagsOf(hints),
    subtitleTexts(result),
  );
  let total = score;
  const out = [...reasons];
  if (exactHash) {
    total += 200;
    out.unshift("exact file match");
  }
  if (result.hearingImpaired) total -= 25;
  return {
    score: total,
    reasons: out,
    sourceRank,
    exactHash,
    confidence: exactHash ? "exact" : confidence,
  };
}

export function streamMatchScore(result: SubResult, hints: StreamHints | undefined): number {
  return streamMatchDetail(result, hints).score;
}

export function compareSubtitleMatch(
  a: SubResult,
  b: SubResult,
  hints: StreamHints | undefined,
): number {
  return compareStreamMatch(a, streamMatchDetail(a, hints), b, streamMatchDetail(b, hints));
}

/** Which of two matches fits the file better, or 0 when both fit equally well. */
export function compareFit(aMatch: StreamMatch, bMatch: StreamMatch): number {
  const confidence =
    subtitleConfidenceRank(bMatch.confidence) - subtitleConfidenceRank(aMatch.confidence);
  if (confidence !== 0) return confidence;
  if (aMatch.sourceRank !== bMatch.sourceRank) return bMatch.sourceRank - aMatch.sourceRank;
  return bMatch.score - aMatch.score;
}

/** For a long list, where working out each match again for every comparison takes too long. */
export function compareStreamMatch(
  a: SubResult,
  aMatch: StreamMatch,
  b: SubResult,
  bMatch: StreamMatch,
): number {
  const fit = compareFit(aMatch, bMatch);
  if (fit !== 0) return fit;
  const downloads = (b.downloads ?? 0) - (a.downloads ?? 0);
  if (downloads !== 0) return downloads;
  return (a.title || "").localeCompare(b.title || "", undefined, { numeric: true });
}

function strongProviderConfidenceRank(result: SubResult): number {
  switch (result.providerMatch?.confidence) {
    case "exact":
      return 2;
    case "high":
      return 1;
    default:
      return 0;
  }
}

function weakProviderConfidenceRank(result: SubResult): number {
  switch (result.providerMatch?.confidence) {
    case "medium":
      return 3;
    case "low":
      return 2;
    case "unknown":
      return 1;
    default:
      return 0;
  }
}

function timingRank(result: SubResult): number {
  switch (result.timingStatus) {
    case "aligned":
      return 4;
    case "fixed-offset":
      return 3;
    case "drifting":
      return 2;
    case "unmeasurable":
      return 1;
    default:
      return 0;
  }
}

function providerScore(result: SubResult): number {
  const score = result.providerMatch?.score;
  if (score == null || !Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(1, score > 1 ? score / 100 : score));
}

/** Where the providers count a show without seasons, its file may still name the season and episode. */
function isFileEpisode(result: SubResult, hints: StreamHints): boolean {
  if (result.season == null || result.episode == null || hints.season != null) return false;
  const file = fileTagsOf(hints);
  return result.season === file.season && result.episode === file.episode;
}

function explicitEpisodeMismatch(result: SubResult, hints: StreamHints | undefined): boolean {
  if (!hints) return false;
  if (result.season != null && hints.season != null && result.season !== hints.season) return true;
  if (result.episode == null || hints.episode == null || isFileEpisode(result, hints)) return false;
  return result.episode !== hints.episode && result.episode !== hints.absoluteEpisode;
}

function explicitEpisodeRank(result: SubResult, hints: StreamHints | undefined): number {
  if (!hints) return 0;
  let rank = isFileEpisode(result, hints) ? 3 : 0;
  if (result.season != null && hints.season != null && result.season === hints.season) rank += 1;
  if (result.episode != null && hints.episode != null && result.episode === hints.episode)
    rank += 2;
  if (result.episodeConfirmed) rank += 2;
  return rank;
}

function stableCandidateKey(result: SubResult): string {
  return [
    result.source,
    result.id,
    normalizeLang(result.lang),
    result.url,
    result.release ?? "",
    result.rawFilename ?? "",
  ]
    .join("|")
    .toLowerCase();
}

export function stableTextCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Global auto-selection order. Menu presentation deliberately uses a separate interleaver. */
export function rankSubtitleCandidates(
  results: SubResult[],
  preferredLangs: string[],
  hints?: StreamHints,
): SubResult[] {
  const matches = new Map<SubResult, StreamMatch>();
  return results
    .filter((result) => !isGeneratedLangLabel(result.lang))
    .filter((result) => preferredLangs.length === 0 || langScore(result.lang, preferredLangs) >= 0)
    .filter((result) => !result.forced && !result.foreignOnly)
    .filter((result) => !explicitEpisodeMismatch(result, hints))
    .filter((result) => {
      const match = streamMatchDetail(result, hints);
      matches.set(result, match);
      return match.confidence !== "incompatible";
    })
    .sort((a, b) => {
      const movieHash = Number(b.hash === "moviehash") - Number(a.hash === "moviehash");
      if (movieHash !== 0) return movieHash;

      const language = langScore(b.lang, preferredLangs) - langScore(a.lang, preferredLangs);
      if (language !== 0) return language;

      const strongProvider = strongProviderConfidenceRank(b) - strongProviderConfidenceRank(a);
      if (strongProvider !== 0) return strongProvider;
      if (strongProviderConfidenceRank(a) > 0) {
        const providerMatchScore = providerScore(b) - providerScore(a);
        if (providerMatchScore !== 0) return providerMatchScore;
      }

      const episode = explicitEpisodeRank(b, hints) - explicitEpisodeRank(a, hints);
      if (episode !== 0) return episode;

      const aMatch = matches.get(a)!;
      const bMatch = matches.get(b)!;
      const localConfidence =
        subtitleConfidenceRank(bMatch.confidence) - subtitleConfidenceRank(aMatch.confidence);
      if (localConfidence !== 0) return localConfidence;
      if (aMatch.sourceRank !== bMatch.sourceRank) return bMatch.sourceRank - aMatch.sourceRank;
      if (aMatch.score !== bMatch.score) return bMatch.score - aMatch.score;

      const timing = timingRank(b) - timingRank(a);
      if (timing !== 0) return timing;

      const weakProvider = weakProviderConfidenceRank(b) - weakProviderConfidenceRank(a);
      if (weakProvider !== 0) return weakProvider;
      const providerMatchScore = providerScore(b) - providerScore(a);
      if (providerMatchScore !== 0) return providerMatchScore;

      const machine = Number(a.machineTranslated === true) - Number(b.machineTranslated === true);
      if (machine !== 0) return machine;
      const trusted = Number(b.fromTrusted === true) - Number(a.fromTrusted === true);
      if (trusted !== 0) return trusted;
      const rating = (b.rating?.score ?? 0) - (a.rating?.score ?? 0);
      if (rating !== 0) return rating;
      const ratingCount = (b.rating?.total ?? 0) - (a.rating?.total ?? 0);
      if (ratingCount !== 0) return ratingCount;
      const downloads = (b.downloads ?? 0) - (a.downloads ?? 0);
      if (downloads !== 0) return downloads;
      return stableTextCompare(stableCandidateKey(a), stableCandidateKey(b));
    });
}
