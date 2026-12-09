import type { Stream } from "../types";
import { hasRejectedEpisodeSpan, parseEpisodeSpan } from "@/lib/episode-span";

const VIDEO_FILE_RX = /\.(?:mkv|mp4|m4v|avi|webm|mov|ts|m2ts|wmv|mpg)$/i;
// Other add-ons label their lines with a picture ("📄 file.mkv"); their first line is
// often the show's name and not a torrent's.
const LABELLED_RX = /^\p{Extended_Pictographic}/u;
// "S03E05" and "3x05". Two digits at most before the "x", or "720x480" is an episode.
const EPISODE_CODE_RX =
  /(?:^|[^a-z0-9])(?:s(\d{1,3})[ ._-]*e(\d{1,4})|(\d{1,2})x(\d{1,3}))(?!\d)/gi;
// What makes one episode the first of several: "- 01 ~ 12", "EP_1-5", "E01-E12", "1 thru 13".
// Not a picture's size: "S03E05 - 1080p", "E05 - 4K".
const RANGE_AFTER = String.raw`\s*(?:[-~]|to\b|thru\b)\s*(?:[eE][pP]?)?\s*\d(?!\d*[pPiIkK]\b)`;
const RANGE_AFTER_RX = new RegExp(String.raw`^${RANGE_AFTER}`, "i");
const NO_RANGE_AFTER = String.raw`(?!${RANGE_AFTER})`;
// "- 52", "- 52v2". A year after the dash is not an episode.
const DASH_EPISODE_RX = new RegExp(
  String.raw`\s-\s(?!(?:19|20)\d\d(?!\d))\d{1,4}(?:v\d)?(?=$|[\s[(.])${NO_RANGE_AFTER}`,
);
// "E05", "Ep 5", "Episode 5".
const WORD_EPISODE_RX = new RegExp(
  String.raw`(?:^|[^a-z0-9])(?:episode|ep|e)[ ._]?\d{1,4}(?![\da-z])${NO_RANGE_AFTER}`,
  "i",
);
// "01 - 08", "(48-59)", "Seasons 1 - 2 - 3": several, where the numbers rise. Read only where no
// episode's own code is, which can stand beside "(2010-2013)" or "DTS-HD.MA.5.1-7.1".
const NUMBER_RANGE_RX = /\b(?:ep?)?(\d{1,4})\s*(?:[-~]|to|thru)\s*(?:ep?)?(\d{1,4})\b/i;
// "[Batch]", "Complete", "12 episodes".
const SEVERAL_RX = /\b(?:batch|complete|\d+\s+episodes)\b/i;

function namesOneEpisode(release: string): boolean {
  if (SEVERAL_RX.test(release)) return false;
  const span = parseEpisodeSpan(release);
  if (span ? span.episodeEnd > span.episode : hasRejectedEpisodeSpan(release)) return false;
  const codes = new Set<string>();
  for (const m of release.matchAll(EPISODE_CODE_RX)) {
    if (RANGE_AFTER_RX.test(release.slice(m.index + m[0].length))) return false;
    codes.add(`${Number(m[1] ?? m[3])}:${Number(m[2] ?? m[4])}`);
  }
  if (codes.size > 0) return codes.size === 1;
  const range = NUMBER_RANGE_RX.exec(release);
  if (range && Number(range[1]) < Number(range[2])) return false;
  return DASH_EPISODE_RX.test(release) || WORD_EPISODE_RX.test(release);
}

/**
 * A file inside a torrent of several episodes: the add-on writes the torrent's name
 * and, under it, the name of the file, and the torrent's name is not that of one
 * episode. `seasonPack` is a pack whose file is not known and stays what ranks.
 */
export function parseFromBatch(stream: Stream, seeders: number | null): boolean {
  // Only a torrent is a batch: one played from peers, or one listed with its seeders.
  if (!stream.infoHash && seeders == null) return false;
  const [release, line] = (stream.title?.trim() || stream.description?.trim() || "")
    .split("\n")
    // Also drops the "\r" of Windows line ends.
    .map((text) => text.trim())
    .filter(Boolean);
  // With no file line, an episode the add-on picks from further inside the torrent: "Chainsaw Man
  // S01" playing file 4, "Chainsaw Man S01E05.mkv". The first file is no sign the torrent holds
  // more, and a film's torrent often holds a sample before the film.
  const hint = stream.behaviorHints?.filename;
  const picked = (stream.fileIdx ?? 0) > 0 && hint && namesOneEpisode(hint) ? hint : undefined;
  const file = line && VIDEO_FILE_RX.test(line) ? line : picked;
  if (!release || !file || !VIDEO_FILE_RX.test(file)) return false;
  if (LABELLED_RX.test(release) || LABELLED_RX.test(file)) return false;
  return !namesOneEpisode(release);
}
