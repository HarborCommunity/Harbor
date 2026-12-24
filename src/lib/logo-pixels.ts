import { safeFetchBytes } from "@/lib/safe-fetch";

const WIDEST = 400;
const PATIENCE_MS = 15_000;

/**
 * The logo server sometimes sends its cross-origin header twice, and then no page may read the picture.
 * The page's own request comes first: it is answered from the picture that was just shown.
 */
async function bytesOf(src: string): Promise<Blob | null> {
  try {
    const own = await fetch(src, { signal: AbortSignal.timeout(PATIENCE_MS) });
    if (own.ok) return await own.blob();
  } catch {
    /* not allowed from the page */
  }
  if (!/^https?:/.test(src)) return null;
  const res = await safeFetchBytes(src, undefined, PATIENCE_MS);
  if (!res.ok) return null;
  return new Blob([await res.arrayBuffer()], { type: res.headers.get("content-type") ?? "" });
}

export type LogoPixels = {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  natural: { width: number; height: number };
};

/** The points of a small copy of the picture, or null when it cannot be read. */
export async function readLogoPixels(src: string): Promise<LogoPixels | null> {
  const blob = await bytesOf(src);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const natural = { width: picture.naturalWidth, height: picture.naturalHeight };
    if (!natural.width || !natural.height) return null;
    const scale = Math.min(1, WIDEST / natural.width, WIDEST / natural.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(natural.width * scale));
    canvas.height = Math.max(1, Math.round(natural.height * scale));
    const draw = canvas.getContext("2d", { willReadFrequently: true });
    if (!draw) return null;
    draw.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const { data, width, height } = draw.getImageData(0, 0, canvas.width, canvas.height);
    return { data, width, height, natural };
  } finally {
    URL.revokeObjectURL(url);
  }
}
