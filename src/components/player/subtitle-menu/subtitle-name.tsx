import { memo } from "react";
import { detectGroup, detectSource } from "@/lib/subtitles/release-match";
import { streamTagsOf, type StreamHints } from "@/lib/subtitles/stream-hints";

/** Keep the provider's punctuation intact, including language suffixes after the release group. */
export const SubtitleName = memo(function SubtitleName({
  title,
  hints,
}: {
  title: string;
  hints?: StreamHints | null;
}) {
  const video = hints && streamTagsOf(hints);
  const stem = title.replace(/(?:\.[a-z]{2,12})?\.(?:srt|vtt|ass|ssa|sub|sup|idx|smi|ttml)$/i, "");
  const group = detectGroup(stem);
  return title.split(/(\b[a-z0-9]+(?:-(?:dl|rip|ray|ts|cam|r))?\b)/gi).map((part, i) => {
    if (i % 2 === 0) return part;
    const isGroup = group === part.toUpperCase() && !detectSource(part);
    const resolution = /^(4k|uhd)$/i.test(part) ? "2160p" : part.toLowerCase();
    const matches =
      video &&
      ((isGroup && group === video.group) ||
        (video.source && detectSource(part) === video.source) ||
        resolution === video.resolution);
    const text = isGroup ? (
      <strong key={i} className="font-extrabold">
        {part}
      </strong>
    ) : (
      part
    );
    return matches ? (
      <mark
        key={i}
        className="bg-transparent text-inherit underline decoration-accent underline-offset-2"
      >
        {text}
      </mark>
    ) : (
      text
    );
  });
});
