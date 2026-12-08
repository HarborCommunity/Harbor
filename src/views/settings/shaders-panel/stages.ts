import { Maximize2, Palette, Sparkles, Sun, Wand2, type LucideIcon } from "../icons";
import type { ShaderContent, ShaderStage } from "@/lib/player/shader-catalog";

export { CONTENT_LABEL, STAGE_LABEL, TIER_LABEL, TIER_LOAD } from "./stage-labels";

export const STAGE_SEQUENCE: ShaderStage[] = [
  "prescale",
  "restore",
  "chroma",
  "sharpen",
  "tonemap",
];

export const STAGE_ICON: Record<ShaderStage, LucideIcon> = {
  prescale: Maximize2,
  restore: Wand2,
  chroma: Palette,
  sharpen: Sparkles,
  tonemap: Sun,
};

export function appliesLabel(content: ShaderContent): string {
  if (content === "hdr") return "Applies only to HDR sources when you play them.";
  if (content === "anime") return "Applies to anime when you play it.";
  if (content === "live") return "Applies to live action when you play it.";
  return "Applies when you play something. Only visibly changes the picture when the video is being scaled.";
}

// Hangul, kana and CJK signs: each takes a full em of the control's 15px text, where a Latin
// letter takes about half of it.
const FULL_WIDTH = /[\u1100-\u115f\u2e80-\u9fff\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/g;

export function segmentedWide(labels: readonly string[]): boolean {
  const n = labels.length;
  if (n === 0) return false;
  const chars = labels.reduce((sum, label) => sum + label.length, 0);
  const fullWidth = labels.reduce((sum, label) => sum + (label.match(FULL_WIDTH)?.length ?? 0), 0);
  return 8 + 2 * (n - 1) + 32 * n + 8.2 * (chars - fullWidth) * 1.3 + 15.5 * fullWidth > 320;
}
