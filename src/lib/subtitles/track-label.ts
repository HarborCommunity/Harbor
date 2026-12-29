import { isUndeterminedLang, languageName } from "./language";
import type { SubtitleLoadMetadata } from "./types";

type SubtitleTrackLabelInput = {
  id?: string;
  lang?: string;
  title?: string;
  codec?: string;
  external?: boolean;
  imported?: boolean;
};

const TRANSPORT =
  /^(?:[a-z][a-z\d+.-]*:)?\/\/|^(?:data|blob|magnet|https?|file|content):|[?#][^\\/]*=/i;

/** Prepared filenames may be download URLs, paths inside archives, or even video names. */
export function subtitleFilename(raw?: string): string | undefined {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || TRANSPORT.test(name)) return undefined;
  const base = name.split(/[\\/]/).pop();
  return base && /\.(?:srt|vtt|ass|ssa|sub|sup|idx|smi|ttml)$/i.test(base) ? base : undefined;
}

/** Only a direct file import has a trustworthy playback path. Restores carry originalUrl,
 * and synced tracks and prepared downloads use internal working files. */
export function subtitleLoadFilename(url: string, metadata?: SubtitleLoadMetadata) {
  return (
    subtitleFilename(metadata?.rawFilename) ??
    (metadata?.imported && !metadata.originalUrl && !metadata.prepared
      ? subtitleFilename(url)
      : undefined)
  );
}

function formatLabel(format?: string, codec?: string) {
  const tag = (format || codec)?.trim().toUpperCase();
  if (tag?.includes("SUBRIP")) return "SRT";
  if (tag?.includes("WEBVTT")) return "VTT";
  if (tag?.includes("PGS")) return "PGS";
  if (tag?.includes("SUBSTATION ALPHA")) return "ASS";
  return tag;
}

export function subtitleDisplayName(
  filename: string | undefined,
  release: string | undefined,
  fallback: string | undefined,
  format?: string,
  codec?: string,
) {
  const pack = release?.trim();
  const title = filename || pack || fallback?.trim();
  return {
    title,
    release: pack !== title ? pack : undefined,
    format: subtitleFilename(title) ? undefined : formatLabel(format, codec),
  };
}

export function subtitleTrackLanguageLabel(track: SubtitleTrackLabelInput): string {
  if (track.imported) return "Unknown";
  if (isUndeterminedLang(track.lang)) return track.external ? "Unknown" : "Embedded";
  return languageName(track.lang!);
}

export function subtitleTrackTitle(track: SubtitleTrackLabelInput): string {
  const title = track.title?.trim();
  if (title && title !== track.lang) return title;
  if (track.external) return "External subtitle";
  const id = track.id?.trim().replace(/^(?:mkv|mp4)-/, "");
  const codec = track.codec?.trim().toUpperCase();
  return [id ? `Embedded ${id}` : "Embedded track", codec].filter(Boolean).join(" · ");
}
