import { X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Play } from "@/components/icons/play-filled";
import { ModalShell, useModalExit } from "@/components/modal-shell";
import { fmtTime } from "@/components/player/transport/transport-utils";
import { useBigPictureActive } from "@/lib/big-picture";
import { useContinueWatching, type CwCard } from "@/lib/continue-watching";
import { useT } from "@/lib/i18n";
import { useOnboarding } from "@/lib/onboarding";
import { useProfiles } from "@/lib/profiles";
import { useView, useViewActions } from "@/lib/view";

const SHOW_DELAY_MS = 1200;
const COUNTDOWN_SEC = 8;

/**
 * Offers the most recent in-progress title when the app opens. The prompt appears
 * once per launch and stays away while a title is already playing.
 */
export function ContinuePrompt() {
  const t = useT();
  const titleId = useId();
  const { onboarded } = useOnboarding();
  const { activeId, pickerOpen } = useProfiles();
  const bigPicture = useBigPictureActive();
  const { topKind } = useView();
  const { openPicker } = useViewActions();
  const cards = useContinueWatching(undefined, 20);
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);
  const [card, setCard] = useState<CwCard | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);

  const resumable = useMemo(
    () => cards.find((c) => c.positionMs > 0 && c.durationMs > 0) ?? null,
    [cards],
  );

  useEffect(() => {
    setReady(false);
    setClosed(false);
    setCard(null);
    setCountdown(null);
    const id = window.setTimeout(() => setReady(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [activeId]);

  useEffect(() => {
    if (!ready || closed || card || !onboarded || bigPicture || pickerOpen || !activeId) return;
    if (topKind === "player") return;
    if (topKind !== "home" && topKind !== "discover" && topKind !== "library") return;
    if (resumable) setCard(resumable);
  }, [ready, closed, card, onboarded, bigPicture, pickerOpen, activeId, topKind, resumable]);

  useEffect(() => {
    if (!card || closed) return;
    setCountdown(COUNTDOWN_SEC);
    const id = window.setInterval(() => {
      setCountdown((n) => {
        if (n == null) return n;
        if (n <= 1) {
          window.clearInterval(id);
          setClosed(true);
          return 0;
        }
        return n - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [card, closed]);

  const onClose = useCallback(() => setClosed(true), []);
  const { closing, close } = useModalExit(onClose);

  if (!card || closed) return null;
  if (topKind !== "home" && topKind !== "discover" && topKind !== "library") return null;

  const progress = Math.max(0, Math.min(1, card.positionMs / card.durationMs));
  const episode =
    card.type === "series" && card.season != null && card.episode != null
      ? { season: card.season, episode: card.episode, videoId: card.videoId }
      : undefined;
  const episodeLabel = episode ? `S${episode.season} E${episode.episode}` : null;
  const continueWatching = () => {
    setClosed(true);
    openPicker(
      {
        id: card.id,
        type: card.type,
        name: card.name,
        poster: card.poster,
        background: card.background,
      },
      episode,
      { autoPlay: true, resume: true },
    );
  };

  return (
    <ModalShell closing={closing} onDismiss={close} width={640} labelledBy={titleId}>
      <div className="relative">
        {card.background && (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-32 overflow-hidden opacity-30">
            <img src={card.background} alt="" className="h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-b from-transparent to-surface" />
          </div>
        )}
        <div className="relative flex items-start gap-5 p-6">
          {card.poster && (
            <img
              src={card.poster}
              alt=""
              className="hidden h-40 w-28 shrink-0 rounded-lg object-cover ring-1 ring-edge sm:block"
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex items-start gap-3">
              <h2 id={titleId} className="flex-1 text-[17px] font-semibold tracking-tight text-ink">
                {t("Continue where you left off")}
              </h2>
              <button
                type="button"
                onClick={close}
                aria-label={t("Close")}
                className="-end-1 -top-1 grid h-8 w-8 shrink-0 place-items-center rounded-md text-ink-subtle transition-colors hover:bg-elevated hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>
            <p className="truncate text-[15px] font-semibold text-ink">{card.name}</p>
            {episodeLabel && (
              <p className="text-[12.5px] font-medium text-ink-subtle">{episodeLabel}</p>
            )}
            <div className="mt-2 flex flex-col gap-1.5">
              <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${progress * 100}%` }}
                />
              </div>
              <p className="text-[12.5px] font-medium tabular-nums text-ink-muted">
                {fmtTime(card.positionMs / 1000)} / {fmtTime(card.durationMs / 1000)}
              </p>
              {countdown != null && countdown > 0 && (
                <p className="text-[12px] font-medium tabular-nums text-ink-subtle">
                  {t("Disappears in {n} sec", { n: countdown })}
                </p>
              )}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={continueWatching}
                className="flex h-9 items-center gap-2 rounded-md bg-accent px-4 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90"
              >
                <Play size={13} fill="currentColor" />
                {t("Continue watching")}
              </button>
              <button
                type="button"
                onClick={close}
                className="harbor-press-pop h-9 rounded-md bg-elevated px-4 text-[12.5px] font-semibold text-ink-muted transition-colors hover:text-ink"
              >
                {t("Close")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
