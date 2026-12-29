import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode } from "@/lib/view";
import { TvMenuKeys } from "@/components/tv-modal-close";
import { parseKitsuId } from "@/lib/providers/kitsu";
import { splitFranchiseDisplaySeason } from "@/lib/streams/anime-identity-core";
import { useT } from "@/lib/i18n";
import { openUrl } from "@/lib/window";
import { exhaustedWords, type SearchOutcome } from "./exhausted-words";

export function AutoExhaustedModal({
  meta,
  episode,
  absoluteEpisode,
  outcome,
  onBrowseAddons,
  onTryAgain,
  onBrowseManually,
  onBack,
}: {
  meta: Meta;
  episode?: PlayEpisode;
  absoluteEpisode?: number | null;
  outcome: SearchOutcome;
  /** Null for a person who may not open the addons. */
  onBrowseAddons: (() => void) | null;
  onTryAgain: () => void;
  onBrowseManually: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const title = meta.name ?? t("this title");
  const partSeason = episode
    ? (splitFranchiseDisplaySeason(parseKitsuId(episode.kitsuStreamId ?? "")) ??
      splitFranchiseDisplaySeason(parseKitsuId(meta.id)))
    : null;
  const epSuffix = episode
    ? absoluteEpisode != null
      ? ` E${absoluteEpisode}`
      : partSeason != null
        ? ` S${partSeason}E${String(episode.episode).padStart(2, "0")}`
        : ` S${episode.imdbSeason ?? episode.season}E${String(episode.imdbEpisode ?? episode.episode).padStart(2, "0")}`
    : "";
  const subject = `Harbor: no working stream for ${title}${epSuffix}`;
  const body =
    `Title: ${title}${epSuffix}\n` +
    `IMDb: ${meta.id ?? ""}\n` +
    `Streams found: ${outcome.found}\n` +
    `Streams tried: ${outcome.tried}\n` +
    `\nWhat happened: Harbor could not find a working stream automatically.\n` +
    `\n(Add any extra detail here)`;
  const { headline, words, reasons, helps } = exhaustedWords(t, {
    title: `${title}${epSuffix}`,
    ...outcome,
  });
  const first =
    helps === "again"
      ? { label: t("Try again"), onClick: onTryAgain }
      : helps === "addons" && onBrowseAddons
        ? { label: t("Browse addons"), onClick: onBrowseAddons }
        : null;
  const reportUrl = `https://github.com/HarborCommunity/Harbor/issues/new?title=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return (
    <main
      data-tv-focus-scope
      className="fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-black px-6"
    >
      <TvMenuKeys onClose={onBack} />
      <div className="w-full max-w-md rounded-2xl bg-elevated p-8 ring-1 ring-edge-soft">
        <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-ink-subtle">
          Harbor
        </p>
        <h2 className="mt-3 text-start text-[24px] font-semibold leading-tight text-ink" dir="auto">
          {headline}
        </h2>
        <p className="mt-3 text-start text-[14px] leading-relaxed text-ink-muted" dir="auto">
          {words}
        </p>
        {reasons.length > 0 && (
          <>
            <p className="mt-3 text-start text-[14px] leading-relaxed text-ink-muted">
              {t("Often it is one of these:")}
            </p>
            <ul
              className="mt-3 list-disc space-y-1.5 ps-4 text-start text-[13.5px] leading-relaxed text-ink-muted"
              dir="auto"
            >
              {reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </>
        )}
        <div className="mt-7 flex flex-col gap-2.5">
          {first && (
            <button
              onClick={first.onClick}
              className="flex h-11 items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
            >
              {first.label}
            </button>
          )}
          <button
            onClick={onBrowseManually}
            className={`flex h-11 items-center justify-center rounded-full ${
              first
                ? "bg-elevated text-[13.5px] font-medium text-ink ring-1 ring-edge-soft transition-colors hover:bg-raised"
                : "bg-ink text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
            }`}
          >
            {t("Open the source list")}
          </button>
          {(outcome.tried > 0 || outcome.found === 0) && (
            <button
              onClick={() => openUrl(reportUrl)}
              className="flex h-11 items-center justify-center rounded-full bg-elevated text-[13.5px] font-medium text-ink ring-1 ring-edge-soft transition-colors hover:bg-raised"
            >
              {t("Report a bug")}
            </button>
          )}
          <button
            onClick={onBack}
            className="mt-1 text-[12.5px] text-ink-muted transition-colors hover:text-ink"
          >
            {t("Back")}
          </button>
        </div>
      </div>
    </main>
  );
}
