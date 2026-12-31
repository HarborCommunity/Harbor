import type { Addon } from "@/lib/addons";

export type AddonFamily =
  | "aiostreams"
  | "aiostatus"
  | "mediafusion"
  | "torrentio"
  | "comet"
  | "other";

export function detectAddonFamily(addon: Pick<Addon, "manifest" | "transportUrl">): AddonFamily {
  const id = (addon.manifest.id ?? "").toLowerCase();
  const name = (addon.manifest.name ?? "").toLowerCase();
  const url = (addon.transportUrl ?? "").toLowerCase();
  const haystack = `${id} ${name} ${url}`;
  if (/aiostatus|aio[\s\-]?status|--status--|stremio[\s\-]?status/.test(haystack))
    return "aiostatus";
  if (/aiostreams|aio[\s\-]?streams/.test(haystack)) return "aiostreams";
  if (/mediafusion/.test(haystack)) return "mediafusion";
  if (/comet/.test(haystack)) return "comet";
  if (/torrentio/.test(haystack)) return "torrentio";
  return "other";
}

const logNumbers = new Map<string, number>();

/** An addon in the log, which goes into support bundles: a number of its own and its kind, as a name can be private. */
export function addonLogLabel(addon: Pick<Addon, "manifest" | "transportUrl">): string {
  const number = logNumbers.get(addon.transportUrl) ?? logNumbers.size + 1;
  logNumbers.set(addon.transportUrl, number);
  return `#${number} ${detectAddonFamily(addon)}`;
}

const STANDARD_ID_SCHEMES = [
  "tt",
  "tmdb:",
  "kitsu:",
  "mal:",
  "anidb:",
  "anilist:",
  "tvdb:",
  "simkl:",
];

export function idScheme(id: string): string {
  return id.startsWith("tt") ? "imdb" : id.split(":")[0];
}

export function hasStandardIdScheme(id: string): boolean {
  return STANDARD_ID_SCHEMES.some((p) => id.startsWith(p));
}

/** An id that only one addon uses can name that addon, or what is watched. */
export function idSchemeInLog(id: string): string {
  return hasStandardIdScheme(id) ? idScheme(id) : "own id";
}

export function isAddonRanked(addon: Pick<Addon, "manifest" | "transportUrl">): boolean {
  const fam = detectAddonFamily(addon);
  return fam === "aiostreams";
}

export function isStatusOnlyAddon(addon: Pick<Addon, "manifest" | "transportUrl">): boolean {
  return detectAddonFamily(addon) === "aiostatus";
}

/**
 * Stremio's Local Files addon: the Stremio app hosts it on loopback (/local-addon). Harbor
 * serves local files from its own library, so the addon can never answer here and querying
 * it only surfaces a spurious failure.
 */
export function isStremioLocalAddon(addon: Pick<Addon, "manifest" | "transportUrl">): boolean {
  const id = (addon.manifest.id ?? "").toLowerCase();
  const url = (addon.transportUrl ?? "").toLowerCase();
  return id === "org.stremio.local" || url.includes("/local-addon/");
}

/**
 * TorBox disabled its hosted Stremio addon (changelog v8.4.4) and removed the hostname from
 * DNS. TorBox playback and cache checks go through the debrid API instead, so the addon is
 * dead weight that would otherwise report "couldn't be reached" on every search.
 */
export function isRetiredTorboxAddon(addon: Pick<Addon, "manifest" | "transportUrl">): boolean {
  const id = (addon.manifest.id ?? "").toLowerCase();
  const url = (addon.transportUrl ?? "").toLowerCase();
  return id === "app.torbox.stremio" || url.includes("stremio.torbox.app");
}
