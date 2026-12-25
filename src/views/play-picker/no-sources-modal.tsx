import { useEffect } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import { isBackKey } from "@/lib/keyboard-navigation";
import { useView } from "@/lib/view";

export function NoSourcesConfiguredModal({ meta }: { meta: Meta }) {
  const { goBack, setView, openSettings } = useView();
  const t = useT();
  const title = meta.name ?? t("this title");
  // Page navigation is off while the picker is up, so nothing else answers Escape here.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isBackKey(e) || e.defaultPrevented) return;
      e.preventDefault();
      goBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goBack]);
  return (
    <main className="fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-black px-6">
      <div className="w-full max-w-md rounded-2xl bg-elevated p-8 ring-1 ring-edge-soft">
        <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-ink-subtle">
          Harbor
        </p>
        <h2 className="mt-3 text-[24px] font-semibold leading-tight text-ink">
          {t("No streaming sources yet")}
        </h2>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-muted">
          {t(
            "Harbor needs at least one streaming source before it can play {title}. Install a stream addon or add a debrid key in settings.",
            { title },
          )}
        </p>
        <ul className="mt-3 space-y-1.5 text-[13.5px] leading-relaxed text-ink-muted">
          <li>{t("· Install a stream addon (Torrentio, Comet, MediaFusion).")}</li>
          <li>
            {t("· Add a debrid key (TorBox, Real-Debrid, AllDebrid, Premiumize, Debrid-Link).")}
          </li>
        </ul>
        <div className="mt-7 flex flex-col gap-2.5">
          <button
            onClick={() => setView("addons")}
            className="flex h-11 items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
          >
            {t("Browse addons")}
          </button>
          <button
            onClick={() => openSettings("streaming", "services", "Debrid services")}
            className="flex h-11 items-center justify-center rounded-full bg-elevated text-[13.5px] font-medium text-ink ring-1 ring-edge-soft transition-colors hover:bg-raised"
          >
            {t("Open settings")}
          </button>
          <button
            onClick={goBack}
            className="mt-1 text-[12.5px] text-ink-subtle transition-colors hover:text-ink-muted"
          >
            {t("Back")}
          </button>
        </div>
      </div>
    </main>
  );
}
