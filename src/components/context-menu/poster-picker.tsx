import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useId, useMemo, useState, useRef } from "react";
import { saveImageToDisk } from "@/lib/download/save-binary";
import type { Meta } from "@/lib/cinemeta";
import { useT, useUiLanguage } from "@/lib/i18n";
import { advanceFocus } from "@/lib/keyboard-navigation";
import { useSettings } from "@/lib/settings";
import { useDragScroll } from "@/lib/use-drag-scroll";
import { clearTitlePoster, setTitlePoster, useTitlePoster } from "@/lib/title-poster";
import { IMG } from "@/lib/providers/tmdb/tmdb-client";
import {
  cachedPosterChoices,
  fetchPosterChoices,
  fetchPosterOriginalLanguage,
  type PosterEntry,
} from "@/lib/providers/tmdb/tmdb-images";
import { ModalShell, useModalExit } from "../modal-shell";
import { posterChoices, type PosterChoice } from "./poster-choices";
import { PosterGrid, PAGE_SIZE } from "./poster-grid";

function usePosters(meta: Meta, key: string, closing: boolean, attempt: number) {
  const [posters, setPosters] = useState<PosterEntry[]>(() =>
    key && meta.id.startsWith("tmdb:") ? cachedPosterChoices(meta.id, meta.originalLanguage) : [],
  );
  const [language, setLanguage] = useState(meta.originalLanguage);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    if (closing) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      if (!key) {
        setPosters([]);
        return;
      }
      const { posterSource } = await import("./poster-source");
      const source = await posterSource(meta, key, signal);
      signal.throwIfAborted();
      if (!source) {
        if (navigator.onLine === false) throw new Error("Offline");
        return;
      }
      const cached = cachedPosterChoices(source.id, source.language);
      if (cached.length) setPosters(cached);
      // A slow or missing title detail must never block the images request.
      if (source.language) setLanguage(source.language);
      else
        void fetchPosterOriginalLanguage(key, source.id)
          .then((original) => {
            if (!signal.aborted && original) setLanguage(original);
          })
          .catch(() => {});
      const result = await fetchPosterChoices(key, source.id, attempt > 0);
      signal.throwIfAborted();
      if (!result) throw new Error("Poster request failed");
      setPosters(result);
    }
    setStatus("loading");
    void load().then(
      () => {
        if (!signal.aborted) setStatus("ready");
      },
      () => {
        if (!signal.aborted) setStatus("failed");
      },
    );
    return () => controller.abort();
  }, [meta, key, closing, attempt]);
  return { posters, language, status };
}

// TMDB identifies an artwork by its path, regardless of the requested rendition.
function rendition(url: string, size: "w342" | "original") {
  if (!url.startsWith(IMG + "/")) return url;
  return url.replace(/\/t\/p\/(?:w\d+|original)\//, "/t/p/" + size + "/");
}

export function PosterPicker({
  meta,
  displayedPoster,
  onClose,
}: {
  meta: Meta;
  displayedPoster?: string;
  onClose: () => void;
}) {
  const { settings } = useSettings();
  const { closing, close } = useModalExit(onClose);
  const label = useId();
  const pinned = useTitlePoster(meta.id);
  const shown = displayedPoster && rendition(displayedPoster, "w342");

  const base = meta.poster && rendition(meta.poster, "w342");
  const fallback = shown || base;
  const current = pinned ? rendition(pinned, "w342") : fallback;
  const [initial] = useState(current);
  const t = useT();
  const locale = useUiLanguage();
  const strip = useDragScroll<HTMLDivElement>();
  const [selection, setSelection] = useState<{ url: string; keyboard: boolean }>();
  const choice = selection?.url;
  const [filter, setFilter] = useState("preferred");
  const [page, setPage] = useState(0);
  const [failed, setFailed] = useState(() => new Set<string>());
  const [attempt, setAttempt] = useState(0);
  const { posters, language, status } = usePosters(
    meta,
    settings.addonOnlyMetadata ? "" : settings.tmdbKey,
    closing,
    attempt,
  );
  const { all, preferred, groups } = useMemo(
    () => posterChoices(posters, language, initial, [fallback, base], failed, locale, t),
    [posters, language, initial, fallback, base, failed, locale, t],
  );
  const filters = [
    ...(preferred.length
      ? [{ id: "preferred", language: t("poster.preferred"), items: preferred }]
      : []),
    { id: "all", language: t("All"), items: all },
    ...groups,
  ];
  const active = filters.find((group) => group.id === filter) ?? filters[0];
  const pages = Math.ceil(active.items.length / PAGE_SIZE);
  const index = Math.max(0, Math.min(page, pages - 1));
  const items = useMemo(
    () => active.items.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE),
    [active.items, index],
  );
  const changed = choice && choice !== current && all.some((item) => item.url === choice);
  const confirm = useRef<HTMLButtonElement>(null);
  const choose = useCallback((url: string, keyboard: boolean) => {
    setSelection({ url, keyboard });
  }, []);
  useLayoutEffect(() => {
    const button = confirm.current;
    if (
      selection?.keyboard &&
      button &&
      !button.disabled &&
      !button.closest("[hidden],[inert],[data-layer-inactive]")
    ) {
      advanceFocus(button);
    }
  }, [selection]);
  const onFailed = useCallback((url: string) => setFailed((prev) => new Set(prev).add(url)), []);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message || saving) return;
    const timer = setTimeout(() => setMessage(""), 2500);
    return () => clearTimeout(timer);
  }, [message, saving]);
  const download = useCallback(
    async ({ url, number }: PosterChoice) => {
      setSaving(true);
      setMessage(t("Downloading..."));
      try {
        const result = await saveImageToDisk(
          rendition(url, "original"),
          (meta.name.trim() || "media") + "-poster-" + number,
        );
        setMessage(result.saved ? t("Saved to disk") : "");
      } catch {
        setMessage(t("Download failed"));
      } finally {
        setSaving(false);
      }
    },
    [meta.name, t],
  );
  function restore() {
    if (!clearTitlePoster(meta.id)) {
      setMessage(t("Could not save changes."));
      return false;
    }
    setSelection(undefined);
    return true;
  }
  return (
    <ModalShell width={434} closing={closing} onDismiss={close} labelledBy={label}>
      <div className="flex shrink-0 items-center gap-2 ps-5 pe-3 pt-2">
        <span className="me-auto min-w-0 truncate text-sm font-semibold text-ink" id={label}>
          {t("poster.change")} – {meta.name}
        </span>
        <span role="status" className="shrink-0 text-xs text-ink-muted">
          {message || (status === "loading" && t("Loading…"))}
        </span>
        <button
          type="button"
          className="rounded-md p-2 text-ink-muted hover:bg-elevated hover:text-ink"
          aria-label={t("Close")}
          onClick={close}
        >
          <X size={16} />
        </button>
      </div>
      {all.length > 1 && (
        <div
          role="group"
          aria-label={t("poster.languages")}
          ref={strip.ref}
          {...strip.handlers}
          className="harbor-scroll mx-3 flex shrink-0 cursor-grab select-none gap-1.5 overflow-x-auto overscroll-contain p-1.5 text-xs active:cursor-grabbing"
        >
          {filters.map(({ id, language, items }) => (
            <button
              key={id}
              type="button"
              aria-pressed={active.id === id}
              onClick={() => {
                setFilter(id);
                setPage(0);
              }}
              className="shrink-0 rounded-full bg-elevated px-3 py-1.5 font-medium text-ink-muted hover:text-ink aria-pressed:bg-accent aria-pressed:text-canvas"
            >
              {language} <span className="tabular-nums opacity-80">{items.length}</span>
            </button>
          ))}
        </div>
      )}
      {status === "failed" || (failed.size > 0 && all.length < 2 && status === "ready") ? (
        <div
          role="status"
          className="flex shrink-0 items-center justify-center gap-3 px-3 py-1 text-xs text-ink-muted"
        >
          {t("poster.loadFailed")}
          <button
            type="button"
            className="rounded-md bg-elevated px-3 py-2 font-semibold text-ink"
            onClick={() => {
              setFailed(new Set());
              setAttempt((n) => n + 1);
            }}
          >
            {t("Retry")}
          </button>
        </div>
      ) : (
        status === "ready" &&
        all.length < 2 && (
          <p role="status" className="px-3 py-2 text-center text-sm text-ink-muted">
            {t("poster.empty")}
          </p>
        )
      )}
      <PosterGrid
        key={active.id + ":" + index}
        items={items}
        current={current}
        selected={choice ?? current}
        closing={closing}
        saving={saving}
        onDownload={download}
        onChoose={choose}
        onFailed={onFailed}
      />
      {pages > 1 && (
        <div className="flex shrink-0 items-center justify-center gap-3 text-xs text-ink-muted">
          <button
            type="button"
            className="rounded-md p-2 hover:bg-elevated disabled:opacity-40"
            aria-label={t("Previous page")}
            disabled={index === 0}
            onClick={() => setPage(index - 1)}
          >
            <ChevronLeft size={16} className="dir-icon" />
          </button>
          <span role="status" dir="ltr" className="tabular-nums">
            {index + 1} / {pages}
          </span>
          <button
            type="button"
            className="rounded-md p-2 hover:bg-elevated disabled:opacity-40"
            aria-label={t("Next page")}
            disabled={index + 1 === pages}
            onClick={() => setPage(index + 1)}
          >
            <ChevronRight size={16} className="dir-icon" />
          </button>
        </div>
      )}
      <div className="flex shrink-0 flex-wrap justify-center gap-3 p-4 text-[13px] font-semibold">
        <button
          type="button"
          className="rounded-md bg-accent px-4 py-2 text-canvas break-words max-w-full disabled:opacity-40"
          ref={confirm}
          disabled={!changed || closing}
          onClick={() => {
            if (!choice || !changed) return;
            if (choice === fallback) {
              if (!restore()) return;
            } else if (!setTitlePoster(meta.id, choice)) {
              setMessage(t("Could not save changes."));
              return;
            }
            close();
          }}
        >
          {t("poster.confirm")}
        </button>
        <button
          type="button"
          className="rounded-md bg-elevated px-4 py-2 text-ink break-words max-w-full disabled:opacity-40"
          disabled={closing || (!pinned && !changed)}
          onClick={restore}
        >
          {t("poster.restore")}
        </button>
      </div>
    </ModalShell>
  );
}
