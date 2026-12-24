import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { placeLogo, type LogoLook } from "@/lib/logo-look";
import type { SettledLogo } from "@/lib/logo-look-memory";
import { useSettledLogo } from "@/lib/use-settled-logo";
import "./title-logo.css";

type Props = Omit<ComponentPropsWithoutRef<"img">, "src" | "onLoad" | "onError"> & {
  src: string;
  /** The picture is there, but its place may still be unknown. */
  onArrive?: () => void;
  /** It is in its place and shown. */
  onLoad?: (img: HTMLImageElement) => void;
  onError?: () => void;
  /** Duration and curve, where the logo fades in. */
  fade?: string;
  /** The ground under it is dark in light themes too. */
  onDark?: boolean;
  /** The place belongs to one title: its logo stays until a better one is ready. */
  keep?: boolean;
  /** Off where something stands right beside it. */
  grow?: boolean;
};

const px = (value: string) => Number.parseFloat(value) || 0;

function limit(value: string, whole: number, drawn: number): number {
  if (/^[\d.]+px$/.test(value)) return px(value);
  return /^[\d.]+%$/.test(value) && whole > 0 ? (px(value) / 100) * whole : drawn;
}

/** The room the picture's own limits leave it, or its box where they do not say. */
function roomOf(img: HTMLImageElement, css: CSSStyleDeclaration) {
  const parent = img.parentElement;
  const around = parent && /%/.test(css.maxWidth + css.maxHeight) ? getComputedStyle(parent) : null;
  const width =
    parent && around ? parent.clientWidth - px(around.paddingLeft) - px(around.paddingRight) : 0;
  const height =
    parent && around ? parent.clientHeight - px(around.paddingTop) - px(around.paddingBottom) : 0;
  return {
    width: limit(css.maxWidth, width, img.offsetWidth),
    height: limit(css.maxHeight, height, img.offsetHeight),
  };
}

function put(img: HTMLImageElement, look: LogoLook | null, grow: boolean): void {
  const css = getComputedStyle(img);
  const from = Number.parseFloat(css.objectPosition);
  const side = from === 0 ? "left" : from === 100 ? "right" : null;
  const width = img.offsetWidth;
  const height = img.offsetHeight;
  // A box that was stretched is wider than the picture in it.
  const fit = look ? Math.min(width / look.width, height / look.height) : 0;
  const place =
    look && fit > 0
      ? placeLogo(look, grow ? roomOf(img, css) : { width, height }, {
          from: side ?? "left",
          grow,
          fit,
        })
      : null;
  const scale = place?.scale ?? 1;
  const shift = look && place && side ? (place.shift * look.width * fit) / width : 0;
  if (scale === 1 && shift === 0) {
    delete img.dataset.logoPlaced;
    return;
  }
  img.style.setProperty("--logo-from", css.objectPosition);
  img.style.setProperty("--logo-shift", `${Math.round(shift * 1e4) / 100}%`);
  img.style.setProperty("--logo-scale", String(Math.round(scale * 1e3) / 1e3));
  img.dataset.logoPlaced = "";
}

/**
 * The logo of a title: its drawing, not its picture, begins at the edge of the text, is not lost in its place,
 * and can be read. `max-w-*`, `max-h-*` and `object-left`, `-right` or the middle say where that place is.
 */
export function TitleLogo({ keep, ...props }: Props) {
  return <Logo key={keep ? "" : props.src} {...props} />;
}

function Logo({
  src,
  onArrive,
  onLoad,
  onError,
  fade,
  onDark = false,
  grow = true,
  style,
  ...rest
}: Omit<Props, "keep">) {
  const ref = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  /** The last logo that was ready: it stays, as it stands, until the next one is. */
  const [last, setLast] = useState<SettledLogo | null>(null);

  const known = useSettledLogo(src, !!last || loaded === src, onDark);
  const logo = known && known.src === gone ? { src, look: null } : known;
  const shown = (logo ?? last)?.src ?? src;
  const ready = !!logo && loaded === shown;
  if (ready && (last?.src !== logo.src || last.look !== logo.look)) setLast(logo);
  const drawn = ready ? logo : last;
  const look = drawn?.look ?? null;
  const repair = look?.repair;

  useLayoutEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth > 0) setLoaded(shown);
  }, [shown]);

  // Called between layout and paint, so the logo is never seen in the wrong place.
  const seen = !!drawn;
  useLayoutEffect(() => {
    const img = ref.current;
    if (!img || !seen) return;
    const observer = new ResizeObserver(() => put(img, look, grow));
    observer.observe(img);
    return () => observer.disconnect();
  }, [seen, look, grow]);

  const tell = useRef({ onArrive, onLoad });
  tell.current = { onArrive, onLoad };
  useLayoutEffect(() => {
    if (loaded === shown) tell.current.onArrive?.();
  }, [loaded, shown]);
  useLayoutEffect(() => {
    if (ready && ref.current) tell.current.onLoad?.(ref.current);
  }, [ready, shown]);

  return (
    <img
      {...rest}
      ref={ref}
      src={shown}
      data-logo-repair={typeof repair === "number" ? "lighter" : repair}
      style={{
        ...style,
        ...(seen ? {} : { visibility: "hidden" }),
        ...(fade ? { opacity: seen ? 1 : 0, transition: `opacity ${fade}` } : {}),
        ...(typeof repair === "number" ? { ["--logo-lighter" as string]: repair } : {}),
      }}
      onLoad={() => setLoaded(shown)}
      onError={() => {
        if (shown === src) onError?.();
        else setGone(shown);
      }}
    />
  );
}
