import type { Meta } from "@/lib/cinemeta";
import { parseKitsuId } from "@/lib/providers/kitsu";
import { splitFranchiseDisplaySeason } from "@/lib/streams/anime-identity-core";
import type { PipelineResult } from "@/lib/streams/pipeline";
import type { PlayEpisode } from "@/lib/view";
import type { useAddons } from "./use-addons";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** What came of a search for sources. */
export type SearchOutcome = {
  /** How many sources Harbor started by itself, of how many it lists and how many came at all. */
  tried: number;
  found: number;
  rawCount: number;
  /** Addons whose answer was an error. */
  down: string[];
  /** Harbor does not know all addons, or the search broke off. */
  unread: boolean;
  /** How many addons were asked. */
  addonCount: number;
  debridCount: number;
  noStreamAddon: boolean;
  /** Nothing else is missing: Nuvio's list cannot be read before somebody signs in again. */
  signInRanOut: boolean;
  inCinemas: boolean;
};

/** The title as the help names it, an episode with its number. */
export function namedTitle(
  title: string,
  meta: Meta,
  episode?: PlayEpisode,
  absoluteEpisode?: number | null,
): string {
  if (!episode) return title;
  if (absoluteEpisode != null) return `${title} E${absoluteEpisode}`;
  const partSeason =
    splitFranchiseDisplaySeason(parseKitsuId(episode.kitsuStreamId ?? "")) ??
    splitFranchiseDisplaySeason(parseKitsuId(meta.id));
  const [season, number] =
    partSeason != null
      ? [partSeason, episode.episode]
      : [episode.imdbSeason ?? episode.season, episode.imdbEpisode ?? episode.episode];
  return `${title} S${season}E${String(number).padStart(2, "0")}`;
}

/** Whether a film that is just out only came as what the filters throw away. */
export function onlyInCinemas(
  meta: Pick<Meta, "type" | "releaseDate" | "inTheaters">,
  rejected: PipelineResult["rejected"] | undefined,
  rawCount: number,
): boolean {
  if (!rejected || meta.type !== "movie" || rawCount === 0) return false;
  const released = meta.releaseDate ? new Date(meta.releaseDate).getTime() : NaN;
  const days = (Date.now() - released) / (1000 * 60 * 60 * 24);
  const isRecent = Number.isNaN(released) ? meta.inTheaters === true : days >= -30 && days < 90;
  if (!isRecent) return false;
  const trash = rejected.filter(
    ({ reason }) =>
      reason.startsWith("cinema-window-") ||
      reason.startsWith("scam-score-") ||
      reason.startsWith("size-too-small-") ||
      reason === "dead-torrent-zero-seeders" ||
      reason.startsWith("suspicious-extension:"),
  );
  return trash.length >= Math.max(3, Math.floor(rawCount * 0.5));
}

/** What comes of asking a debrid service that may answer in a moment. */
const MAY_ANSWER_SOON =
  /^(?:network-error|rate-limited|upstream-unavailable|timeout|parse-error|http-5\d\d)$/;

export function searchOutcome(
  meta: Meta,
  {
    addons,
    noStreamAddon,
    unreadAddons,
    signInRanOut,
  }: Omit<ReturnType<typeof useAddons>, "readAgain">,
  result: PipelineResult | null,
  counts: Pick<SearchOutcome, "tried" | "found" | "addonCount" | "debridCount">,
): SearchOutcome {
  const rawCount = (result?.raw.addon.length ?? 0) + (result?.raw.library.length ?? 0);
  const mayDebridAnswer = result?.debridErrors?.some((e) => MAY_ANSWER_SOON.test(e.code));
  return {
    ...counts,
    noStreamAddon,
    signInRanOut: signInRanOut && result !== null && !mayDebridAnswer,
    rawCount,
    down: [...new Set(result?.addonErrors?.map((e) => e.name))],
    unread: unreadAddons || !addons || !result,
    inCinemas: counts.found === 0 && onlyInCinemas(meta, result?.rejected, rawCount),
  };
}

/** Nothing came, but Harbor cannot say that there is nothing. */
export function unansweredWords(
  t: Translate,
  {
    down,
    silent = [],
    signInRanOut,
  }: Pick<SearchOutcome, "down" | "signInRanOut"> & { silent?: string[] },
): { headline: string; words: string; helps: "again" | "signIn" } {
  if (signInRanOut && down.length + silent.length === 0) {
    return {
      headline: t("Could not load sources"),
      words: t("Your Nuvio sign-in has expired. Sign in again in Settings."),
      helps: "signIn",
    };
  }
  const headline =
    down.length === 1
      ? t("{name} could not be reached", { name: down[0] })
      : down.length > 1
        ? t("{n} sources couldn't be reached", { n: down.length })
        : silent.length > 0
          ? t("Still waiting for {names}", { names: silent.join(", ") })
          : t("Could not load sources");
  return {
    headline,
    helps: "again",
    words: t("Harbor cannot tell whether this title has sources. Try again in a moment."),
  };
}

/** What to say when Harbor starts nothing by itself: the headline, what happened, what is often behind it and what helps. */
export function exhaustedWords(
  t: Translate,
  {
    title,
    tried,
    found,
    rawCount,
    down,
    unread,
    addonCount,
    debridCount,
    noStreamAddon,
    signInRanOut,
    inCinemas,
  }: SearchOutcome & { title: string },
): {
  headline: string;
  words: string;
  reasons: string[];
  helps: "addons" | "again" | "signIn" | "wider" | null;
} {
  const plain = { reasons: [], helps: null };
  const noKey = t("No debrid key is set up.");
  if (tried > 0) {
    return {
      headline: t("No source played"),
      words: t("Harbor tried the sources it found for {title}, and none of them played.", {
        title,
      }),
      reasons: [
        debridCount > 0 ? t("Your debrid subscription may have expired.") : noKey,
        t(
          "The provider's server could not be reached. It may be offline, or you have no connection.",
        ),
      ],
      helps: null,
    };
  }
  if (found > 0) {
    return {
      ...plain,
      headline: t("No source starts by itself"),
      words: t(
        "Harbor found sources for {title}, but none that it starts without asking. You can pick one yourself.",
        { title },
      ),
    };
  }
  if (inCinemas) {
    return {
      ...plain,
      helps: "wider",
      headline: t("Not out yet"),
      words: t(
        "No clean release has surfaced yet. This may be too new. Harbor's filters dropped everything that came back as wrong-movie noise.",
      ),
    };
  }
  if (rawCount > 0) {
    return {
      ...plain,
      helps: "wider",
      headline: t("The filters dropped everything"),
      words: t(
        "Harbor blocks suspicious files and mismatched releases by default. For older shows and unusual titles this is sometimes too tight.",
      ),
    };
  }
  if (down.length > 0 || unread)
    return { reasons: [], ...unansweredWords(t, { down, signInRanOut }) };
  const headline = t("No sources found");
  if (noStreamAddon || addonCount === 0) {
    return {
      headline,
      words: noStreamAddon
        ? t("No stream addon is installed.")
        : t("No addon in use can find sources for this title."),
      reasons: [],
      helps: "addons",
    };
  }
  const reasons = [
    t("The title is too new, and no source has it yet."),
    t("Older or foreign titles often need another stream addon to find anything."),
  ];
  if (debridCount === 0) reasons.push(noKey);
  return {
    headline,
    words: t("No addon has a source for {title}.", { title }),
    reasons,
    helps: "addons",
  };
}
