import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useOnboarding } from "@/lib/onboarding";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { isMobilePhoneLayout, isTvBuild } from "@/lib/platform";

const HINT_MS = 9000;

export function PlayModeHint({ children }: { children: React.ReactNode }) {
  const t = useT();
  const { settings } = useSettings();
  const { isDismissed, dismiss } = useOnboarding();
  const { openSettings } = useView();
  const visible = settings.instantPlay && !isDismissed("play-mode-hint");
  // The buttons wrap below Play on a phone, so there it goes above them.
  const above = isMobilePhoneLayout();
  const popoverRef = useRef<HTMLDivElement>(null);

  // A remote can't reach the close button, and on a phone too the bubble covers the genres.
  useEffect(() => {
    if (!visible || !(isTvBuild() || isMobilePhoneLayout())) return;
    const timer = window.setTimeout(() => dismiss("play-mode-hint"), HINT_MS);
    return () => window.clearTimeout(timer);
  }, [visible, dismiss]);

  return (
    <span
      className="relative inline-flex"
      onClickCapture={(e) => {
        if (!visible) return;
        if (popoverRef.current && popoverRef.current.contains(e.target as Node)) return;
        dismiss("play-mode-hint");
      }}
    >
      {children}
      {visible && (
        <div
          ref={popoverRef}
          className={`pointer-events-none absolute start-0 z-30 flex w-max max-w-[min(560px,calc(100vw-40px))] ${above ? "bottom-full mb-2" : "top-full mt-2"}`}
        >
          <div className="pointer-events-auto animate-nudge-in relative flex w-full items-center gap-2 rounded-xl border border-edge-soft bg-elevated/95 py-1.5 ps-3.5 pe-2 backdrop-blur-md shadow-[0_18px_50px_-20px_rgba(0,0,0,0.65)]">
            <div
              title={t("Switch to Manual in settings if you'd rather pick the source yourself.")}
              className="flex min-w-0 flex-1 items-center gap-3"
            >
              <p className="min-w-0 truncate text-[13px] font-semibold text-ink">
                {t("Auto-loading the best stream")}
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openSettings("player", "play", "Play button behavior");
                }}
                className="shrink-0 text-[12px] font-semibold text-accent transition-colors hover:underline"
              >
                {t("Open settings")}
              </button>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                dismiss("play-mode-hint");
              }}
              aria-label={t("Dismiss")}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-raised hover:text-ink"
            >
              <X size={13} />
            </button>
            <div
              className={`absolute start-10 h-3 w-3 rotate-45 border-edge-soft bg-elevated/95 ${above ? "top-full -mt-1.5 border-b border-e" : "bottom-full -mb-1.5 border-t border-s"}`}
            />
          </div>
        </div>
      )}
    </span>
  );
}
