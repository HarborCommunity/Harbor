import type { ShaderCatalogEntry, ShaderContent, ShaderStage } from "@/lib/player/shader-catalog";

// The texts of the shader screens, apart from stages.ts so that nothing here needs the icons.
export const STAGE_LABEL: Record<ShaderStage, string> = {
  prescale: "Upscaling",
  restore: "Detail recovery",
  chroma: "Color",
  sharpen: "Sharpening",
  tonemap: "HDR tone-mapping",
};

export const CONTENT_LABEL: Record<ShaderContent, string> = {
  all: "All video",
  anime: "Anime",
  hdr: "HDR only",
  live: "Live action",
};

// Ids, not plain words: on other screens the plain Light is a colour theme and the plain Quality a
// stream's quality, and several languages read the plain Heavy as a font weight.
export const TIER_LABEL: Record<ShaderCatalogEntry["tier"], string> = {
  fast: "shaders.load.light",
  quality: "shaders.load.quality",
  heavy: "shaders.load.heavy",
};

export const TIER_LOAD: Record<ShaderCatalogEntry["tier"], string> = {
  fast: "Light on the graphics card.",
  quality: "Moderate load on the graphics card.",
  heavy: "Heavy on the graphics card.",
};
