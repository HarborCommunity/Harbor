import { Check, Download } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import type { PosterChoice } from "./poster-choices";

export const PAGE_SIZE = 24;
const FIRST = 9;
const CONCURRENT = 4;
const WINDOW_MS = 5000;

type Actions = {
  saving: boolean;
  onChoose: (url: string, keyboard: boolean) => void;
  onDownload: (poster: PosterChoice) => void;
  onFailed: (url: string) => void;
};

const PosterTile = memo(function PosterTile({
  poster,
  current,
  selected,
  priority,
  requested,
  onReady,
  onFailed,
  onChoose,
  onDownload,
  saving,
}: Actions & {
  poster: PosterChoice;
  current: boolean;
  selected: boolean;
  priority: boolean;
  requested: boolean;
  onReady: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLImageElement>(null);
  const [retry, setRetry] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const { url, label, language, resolution } = poster;
  const show = loaded || requested;
  useLayoutEffect(() => {
    const image = ref.current;
    if (!image) return;
    image.src = url;
    // Detaching an img alone can leave its download running in Chromium.
    return () => image.removeAttribute("src");
  }, [url, retry, show]);

  return (
    <div data-poster={url} className="group relative aspect-[2/3] min-w-0">
      <button
        disabled={!loaded}
        type="button"
        aria-label={label}
        title={resolution ? label + " · " + resolution : label}
        aria-current={current}
        aria-pressed={selected}
        onClick={(event) => onChoose(url, event.detail === 0)}
        className={`relative block h-full w-full overflow-hidden rounded-md bg-elevated transition-transform motion-safe:hover:scale-[1.025] ${selected ? "ring-2 ring-accent ring-offset-2 ring-offset-surface" : ""}`}
      >
        {show && (
          <img
            key={String(retry)}
            ref={ref}
            alt=""
            fetchPriority={priority ? "high" : "auto"}
            className="h-full w-full object-cover"
            onLoad={() => {
              setLoaded(true);
              if (!priority) onReady();
            }}
            onError={() => (retry ? onFailed(url) : setRetry(true))}
          />
        )}
        {current && (
          <Check
            size={22}
            className="absolute start-2 top-2 rounded-full bg-accent p-1 text-canvas"
          />
        )}
        <span className="absolute inset-x-1 bottom-1 mx-auto w-fit max-w-[calc(100%-0.5rem)] rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-medium leading-snug text-white [overflow-wrap:anywhere]">
          {language}
        </span>
      </button>
      {loaded && (
        <button
          type="button"
          aria-label={t("Download") + " · " + label}
          title={t("Download")}
          disabled={saving}
          onClick={() => onDownload(poster)}
          className="absolute end-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-canvas/80 text-ink opacity-0 shadow-md backdrop-blur-md transition-opacity group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 disabled:cursor-wait"
        >
          <Download size={15} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
});

export function PosterGrid({
  items,
  current,
  selected,
  closing,
  ...actions
}: Actions & {
  items: PosterChoice[];
  current?: string;
  selected?: string;
  closing: boolean;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(FIRST + CONCURRENT);
  const [visible, setVisible] = useState(() => new Set<string>());
  const deadline = useRef(0);
  useEffect(() => {
    const root = grid.current;
    if (!root || closing || !items.length) return;
    if (typeof IntersectionObserver === "undefined") {
      setLimit(PAGE_SIZE);
      return;
    }
    if (!deadline.current) deadline.current = performance.now() + WINDOW_MS;
    const observer = new IntersectionObserver(
      (entries) => {
        const urls = entries
          .filter((e) => e.isIntersecting)
          .map((e) => (e.target as HTMLElement).dataset.poster!);
        if (urls.length) setVisible((prev) => new Set([...prev, ...urls]));
      },
      { root },
    );
    root.querySelectorAll("[data-poster]").forEach((tile) => observer.observe(tile));
    return () => observer.disconnect();
  }, [items, closing]);
  const onReady = useCallback(() => {
    if (performance.now() < deadline.current) setLimit((n) => Math.min(n + 1, PAGE_SIZE));
  }, []);
  return (
    <div
      ref={grid}
      className="mx-3 grid max-h-[394px] min-h-0 grid-cols-3 gap-3 overflow-y-auto overscroll-contain p-2 max-[420px]:grid-cols-2 [@media(min-height:840px)]:max-h-[595px]"
    >
      {items.map((poster, i) => (
        <PosterTile
          key={poster.url}
          poster={poster}
          priority={i < FIRST}
          requested={!closing && (i < limit || visible.has(poster.url))}
          current={current === poster.url}
          selected={selected === poster.url}
          onReady={onReady}
          {...actions}
        />
      ))}
    </div>
  );
}
