import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import { titleMatches } from "@/lib/streams/trust";
import type { ScoredStream } from "@/lib/streams/types";
import {
  EmptyState,
  FilteredOutState,
  NoSourcesState,
  TheatresEmptyState,
  UnansweredState,
} from "./empty-states";
import { onlyInCinemas } from "./exhausted-words";
import { HiddenSources } from "./hidden-sources";
import { groupRejections } from "./picker-utils";
import { SourceOutages } from "./source-outages";
import type { usePipelineResult } from "./use-pipeline-result";

type PipelineResult = ReturnType<typeof usePipelineResult>["result"];

/** Whether a file may be of another title than the one that is open. */
function mayBeAnother(s: ScoredStream, meta: Meta, otherTitles: string[] | null): boolean {
  const year = parseInt(meta.releaseInfo ?? "", 10) || null;
  return (
    !!s.parsedTitle &&
    ![meta.name, ...(otherTitles ?? [])].some((title) =>
      titleMatches(title, s.parsedTitle!, s.year, year),
    )
  );
}

export function PickerEmptyLadder({
  meta,
  otherTitles,
  result,
  streams,
  silent,
  addonsSettled,
  pipelineDone,
  streamIds,
  debridCount,
  addonCount,
  noStreamAddon,
  unreadAddons,
  signInRanOut,
  allCount,
  rawCount,
  strictMode,
  forceShowAll,
  onOpenLibrarySettings,
  onOpenStreamingSettings,
  onBrowseAddons,
  onSignIn,
  onTryAgain,
  onShowAll,
  onSearchWider,
}: {
  meta: Meta;
  otherTitles: string[] | null;
  result: PipelineResult;
  streams: ScoredStream[];
  /** Add-ons that have not answered yet. */
  silent: string[];
  addonsSettled: boolean;
  pipelineDone: boolean;
  streamIds: string[] | null;
  debridCount: number;
  /** How many add-ons were asked. */
  addonCount: number;
  noStreamAddon: boolean;
  unreadAddons: boolean;
  signInRanOut: boolean;
  allCount: number;
  rawCount: number;
  strictMode: boolean;
  forceShowAll: boolean;
  onOpenLibrarySettings: () => void;
  onOpenStreamingSettings: () => void;
  onBrowseAddons: (() => void) | null;
  onSignIn: (() => void) | null;
  onTryAgain: () => void;
  onShowAll: () => void;
  onSearchWider: () => void;
}) {
  const t = useT();
  const inCinemas = allCount === 0 && onlyInCinemas(meta, result?.rejected, rawCount);
  const browse = onBrowseAddons ? [{ label: t("Browse addons"), onClick: onBrowseAddons }] : [];

  const down = [...new Set(result?.addonErrors?.map((e) => e.name))];
  const unanswered = rawCount === 0 && (unreadAddons || down.length + silent.length > 0);
  const unequipped = (noStreamAddon || addonCount === 0) && rawCount === 0 && !unanswered;
  const doubted = allCount <= 2 && streams.some((s) => mayBeAnother(s, meta, otherTitles));
  const rejected = result?.rejected ?? [];
  const hidden = groupRejections(rejected).reduce((sum, group) => sum + group.count, 0);

  return (
    <>
      {addonsSettled && allCount === 0 && <SourceOutages />}
      {addonsSettled && !!streamIds?.length && allCount === 0 && unanswered && (
        <UnansweredState
          down={down}
          silent={silent}
          signInRanOut={signInRanOut}
          onSignIn={onSignIn}
          onTryAgain={onTryAgain}
        />
      )}
      {addonsSettled && (!streamIds || streamIds.length === 0) && (
        <EmptyState
          message={t(
            "Harbor couldn't resolve a usable ID for this title. Add a TMDB key in Library settings or sign in to Stremio to broaden coverage.",
          )}
          actions={[{ label: t("Open Library settings"), onClick: onOpenLibrarySettings }]}
        />
      )}
      {addonsSettled && !!streamIds?.length && allCount === 0 && unequipped && (
        <EmptyState
          message={
            noStreamAddon
              ? t("No stream addon is installed.")
              : t("No addon in use can find sources for this title.")
          }
          actions={browse}
        />
      )}
      {addonsSettled &&
        streamIds &&
        streamIds.length > 0 &&
        debridCount === 0 &&
        rawCount === 0 &&
        !unanswered &&
        !unequipped &&
        allCount === 0 && (
          <EmptyState
            message={t(
              "No playable streams turned up and no debrid is configured. Real-Debrid, TorBox, AllDebrid, Premiumize or Debrid-Link will unlock raw torrent results. Some addons bake debrid in and play without your own keys.",
            )}
            actions={[{ label: t("Set up a debrid"), onClick: onOpenStreamingSettings }, ...browse]}
          />
        )}
      {addonsSettled &&
        streamIds &&
        streamIds.length > 0 &&
        allCount === 0 &&
        debridCount > 0 &&
        rawCount === 0 &&
        !unanswered &&
        !unequipped && (
          <NoSourcesState
            onBrowseAddons={onBrowseAddons}
            addonCount={addonCount}
            streamIds={streamIds}
            isAnime={meta.id.startsWith("kitsu:") || meta.id.startsWith("mal:")}
          />
        )}
      {addonsSettled &&
        streamIds &&
        streamIds.length > 0 &&
        allCount === 0 &&
        rawCount > 0 &&
        inCinemas && (
          <TheatresEmptyState meta={meta} onShowAll={onShowAll} showingAll={forceShowAll} />
        )}
      {addonsSettled &&
        streamIds &&
        streamIds.length > 0 &&
        allCount === 0 &&
        rawCount > 0 &&
        !inCinemas && (
          <FilteredOutState
            rawCount={rawCount}
            rejected={rejected}
            strictMode={strictMode}
            forceShowAll={forceShowAll}
            onSearchWider={onSearchWider}
          />
        )}

      {pipelineDone && allCount > 0 && !doubted && !forceShowAll && (
        <HiddenSources rejected={rejected} onShowAll={onShowAll} />
      )}
      {pipelineDone && allCount > 0 && doubted && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/30 bg-amber-300/[0.06] px-5 py-3.5 text-[13px] text-ink">
          <div className="flex min-w-0 flex-1 flex-col">
            <p className="font-semibold text-amber-200">
              {allCount === 1
                ? t("Only 1 source after filtering")
                : t("Only 2 sources after filtering")}
            </p>
            <p className="text-[12.5px] leading-snug text-ink-muted">
              {allCount === 1
                ? t(
                    "Clean releases for this title haven't surfaced yet. The result below may not match the title you're looking for, so confirm the filename and size before playing.",
                  )
                : t(
                    "Clean releases for this title are still scarce. Confirm the filename and size before playing.",
                  )}
              {hidden > 0 && !forceShowAll && (
                <>
                  {" "}
                  {hidden === 1
                    ? t("Harbor dropped {n} suspicious or mismatched result.", {
                        n: hidden,
                      })
                    : t("Harbor dropped {n} suspicious or mismatched results.", {
                        n: hidden,
                      })}
                </>
              )}
            </p>
          </div>
          {hidden > 0 && !forceShowAll && (
            <button
              onClick={onShowAll}
              className="shrink-0 rounded-full border border-amber-300/40 bg-amber-300/10 px-4 py-2 text-[12.5px] font-semibold text-amber-100 transition-[transform,background-color] hover:scale-[1.02] hover:bg-amber-300/20 active:scale-[0.98]"
            >
              {t("Show everything anyway")}
            </button>
          )}
        </div>
      )}
    </>
  );
}
