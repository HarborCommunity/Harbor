import { Star, Trophy } from "lucide-react";
import { labelFor as classicAwardLabel, type ClassicWin } from "@/components/card-award";
import type { CardBadge } from "@/components/card-score-stack";
import { awardSourceMeta, type AwardWin } from "@/lib/anime-awards";
import { useT } from "@/lib/i18n";

export type PosterFactsProps = {
  score?: string;
  isNew?: boolean;
  /** A film's own mark: a rerun (with its year) or in cinemas. Never together with New. */
  status?: "rerun" | "cinema";
  statusYear?: string;
  dub?: boolean;
  awardYear?: string;
  awardTitle?: string;
  /** Plain facts after the score, such as the year on the spotlight card. */
  details?: readonly string[];
  className?: string;
};

/** The facts line under a poster's title: what Harbor rows no longer lay on the poster. */
export function PosterFacts({
  score,
  isNew,
  status,
  statusYear,
  dub,
  awardYear,
  awardTitle,
  details,
  className = "mt-1.5 text-[12px] text-ink-subtle",
}: PosterFactsProps) {
  const t = useT();
  const more = details?.filter((d) => d.trim().length > 0) ?? [];
  if (!score && !isNew && !status && !dub && !awardYear && more.length === 0) return null;
  return (
    <div
      data-poster-facts
      className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 leading-snug ${className}`}
    >
      {score && (
        <span
          dir="ltr"
          className="inline-flex items-center gap-1 font-semibold tabular-nums text-ink-muted"
        >
          <Star size={11} strokeWidth={0} fill="currentColor" aria-hidden />
          {score}
        </span>
      )}
      {more.map((d, i) => (
        <span key={`${d}-${i}`}>{d}</span>
      ))}
      {isNew && (
        <span className="font-semibold text-[color:var(--harbor-page-accent,var(--color-ink))]">
          {t("New")}
        </span>
      )}
      {status && (
        <span className="font-semibold text-ink-muted">
          {status === "rerun" ? t("Rerun") : t("In Cinema")}
          {status === "rerun" && statusYear ? ` · ${statusYear}` : ""}
        </span>
      )}
      {dub && <span>{t("Dub")}</span>}
      {awardYear && (
        <span title={awardTitle} className="inline-flex items-center gap-1 text-[#d9b96a]">
          <Trophy size={11} strokeWidth={2.4} aria-hidden />
          <span dir="ltr">{awardYear}</span>
        </span>
      )}
    </div>
  );
}

/** The value a rating pill shows for its first badge, without the source's logo. */
export function cardBadgeText(badge: CardBadge): string {
  switch (badge.kind) {
    case "rating":
      return badge.value;
    case "rt":
      return `${badge.value}%`;
    case "audience":
    case "trakt":
      return `${Math.round(badge.value)}%`;
    case "letterboxd":
      return (badge.value / 2).toFixed(1);
    case "metacritic":
    case "mdblist":
    case "simkl":
      return String(Math.round(badge.value));
  }
}

/**
 * The facts from the state a card already holds for its overlays. The user's settings that
 * hide a badge hide its fact: rating sources (no badge, no score), `showCardBadges` (New, rerun,
 * in cinemas), `showDubBadge` (folded into `hasDub`), `cardAwardDisplay: "none"` (award).
 */
export function posterFactsFrom(state: {
  badges: readonly CardBadge[];
  isNew: boolean;
  rerun: boolean;
  inCinema: boolean;
  /** The release year a rerun badge names. */
  year?: string;
  showCardBadges: boolean;
  hasDub: boolean;
  awardDisplay: string;
  animeWin?: AwardWin | null;
  classicWin?: ClassicWin | null;
}): PosterFactsProps {
  const first = state.badges[0];
  const award =
    state.awardDisplay === "none"
      ? null
      : state.animeWin
        ? {
            awardYear: String(state.animeWin.year),
            awardTitle: `${awardSourceMeta(state.animeWin.source).name} · ${state.animeWin.categoryName} (${state.animeWin.year})`,
          }
        : state.classicWin
          ? {
              awardYear: classicAwardLabel(state.classicWin),
              awardTitle: classicAwardLabel(state.classicWin),
            }
          : null;
  // As on the poster: a rerun wins over "in cinemas", and either one replaces New.
  const status = !state.showCardBadges
    ? null
    : state.rerun
      ? { status: "rerun" as const, ...(state.year ? { statusYear: state.year } : {}) }
      : state.inCinema
        ? { status: "cinema" as const }
        : null;
  return {
    score: first ? cardBadgeText(first) : undefined,
    isNew: state.showCardBadges && state.isNew,
    ...status,
    dub: state.hasDub,
    ...award,
  };
}
