/**
 * Nuvio & Stremio Addon Origin Registry
 * Tracks whether an addon URL or ID originates from Stremio, Nuvio, or Both.
 * Persists to localStorage so catalog source filtering can resolve origins before sync.
 */

import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

export type AddonOriginTag = "stremio" | "nuvio" | "both" | "custom";

/** One noted addon. `url` is a fingerprint of its address, since the address can hold a key. */
type AddonNote = { url: string; id?: string };
const FINGERPRINT = /^([a-f0-9]{64})?$/;

const STORAGE_KEY_MAP = "harbor.addon_origins.v1";
const STORAGE_KEY_STREMIO = "harbor.addon_origins.stremio.v1";
const STORAGE_KEY_NUVIO = "harbor.addon_origins.nuvio.v1";
/** Whose Stremio addons are noted, as a fingerprint: an old sign-in is known by its key alone. */
const STORAGE_KEY_STREMIO_OWNER = "harbor.addon_origins.stremio.owner.v1";

const ORIGIN_CACHE = new Map<string, AddonOriginTag>();
let memoryStremioList: AddonNote[] = [];
let memoryNuvioList: AddonNote[] = [];

// Initialize ORIGIN_CACHE from localStorage on module load
try {
  const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY_MAP) : null;
  if (raw) {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string") ORIGIN_CACHE.set(k, v as AddonOriginTag);
      }
    }
  }
} catch {}

/**
 * Normalizes a transport URL for identity matching
 */
export function normalizeAddonUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/manifest\.json$/i, "").replace(/\/+$/, "")}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

const fingerprint = (text: string) => bytesToHex(sha256(new TextEncoder().encode(text)));
const markOf = (url: string) => fingerprint(normalizeAddonUrl(url));

/** An addon that could not be read has its address for an id. */
function noteOf(url: string | undefined, id: string | undefined): AddonNote {
  const isAddress = id === url || id?.includes("://");
  return { url: url ? markOf(url) : "", id: isAddress ? undefined : id };
}

const textOf = (value: unknown) => (typeof value === "string" ? value : undefined);

/** An account can hold odd entries: what is no text in them is not noted. */
function notesOf(addons: Array<{ transportUrl: string; manifest?: { id?: string } }>): AddonNote[] {
  return addons.map((a) => noteOf(textOf(a?.transportUrl), textOf(a?.manifest?.id)));
}

function saveOriginsToStorage(): void {
  try {
    if (typeof localStorage !== "undefined") {
      const obj: Record<string, string> = {};
      for (const [k, v] of ORIGIN_CACHE.entries()) {
        obj[k] = v;
      }
      localStorage.setItem(STORAGE_KEY_MAP, JSON.stringify(obj));
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("harbor:addon-origins-updated"));
    }
  } catch {}
}

function readDescriptorList(key: string): AddonNote[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    if (!raw) {
      return key === STORAGE_KEY_STREMIO ? memoryStremioList : memoryNuvioList;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((note) => note && typeof note === "object") : [];
  } catch {
    return key === STORAGE_KEY_STREMIO ? memoryStremioList : memoryNuvioList;
  }
}

function writeDescriptorList(key: string, list: AddonNote[]): void {
  if (key === STORAGE_KEY_STREMIO) memoryStremioList = list;
  else memoryNuvioList = list;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, JSON.stringify(list));
    }
  } catch {}
}

function recomputeOrigins(stremioList: AddonNote[], nuvioList: AddonNote[]): void {
  ORIGIN_CACHE.clear();
  const note = (list: AddonNote[], others: AddonNote[], own: AddonOriginTag) => {
    const marks = new Set(others.map((item) => item.url));
    const ids = new Set(others.map((item) => item.id?.trim().toLowerCase()));
    for (const { url: mark, id } of list) {
      const shared = (!!mark && marks.has(mark)) || (!!id && ids.has(id.trim().toLowerCase()));
      const tag = shared ? "both" : own;
      if (mark && !ORIGIN_CACHE.has(mark)) ORIGIN_CACHE.set(mark, tag);
      if (id && !ORIGIN_CACHE.has(id)) {
        ORIGIN_CACHE.set(id, tag);
        ORIGIN_CACHE.set(id.toLowerCase(), tag);
      }
    }
  };
  note(stremioList, nuvioList, "stremio");
  note(nuvioList, stremioList, "nuvio");
  saveOriginsToStorage();
}

/** `owner` is the account that has them. */
export function recordStremioAddons(
  addons: Array<{ transportUrl: string; manifest?: { id?: string } }>,
  owner?: string,
): void {
  const list = notesOf(addons);
  try {
    if (owner) localStorage.setItem(STORAGE_KEY_STREMIO_OWNER, fingerprint(owner));
    else localStorage.removeItem(STORAGE_KEY_STREMIO_OWNER);
  } catch {}
  writeDescriptorList(STORAGE_KEY_STREMIO, list);
  const nuvioList = readDescriptorList(STORAGE_KEY_NUVIO);
  recomputeOrigins(list, nuvioList);
}

/** Lets go of the noted Stremio addons, unless they are known to be somebody else's. */
export function forgetStremioAddons(owner: string): void {
  const noted = localStorage.getItem(STORAGE_KEY_STREMIO_OWNER);
  if (!noted || noted === fingerprint(owner)) recordStremioAddons([]);
}

export function recordNuvioAddons(
  addons: Array<{ transportUrl: string; manifest?: { id?: string } }>,
): void {
  const list = notesOf(addons);
  writeDescriptorList(STORAGE_KEY_NUVIO, list);
  const stremioList = readDescriptorList(STORAGE_KEY_STREMIO);
  recomputeOrigins(stremioList, list);
}

/** Lets go of the noted Nuvio addons at these addresses. */
export function forgetNuvioOrigins(urls: string[]): void {
  const noted = readDescriptorList(STORAGE_KEY_NUVIO);
  const gone = new Set(urls.map(markOf));
  const kept = noted.filter((addon) => !gone.has(addon.url));
  if (kept.length === noted.length) return;
  writeDescriptorList(STORAGE_KEY_NUVIO, kept);
  recomputeOrigins(readDescriptorList(STORAGE_KEY_STREMIO), kept);
}

/**
 * Resolves the account origin tag for any addon transport URL or addon ID
 */
export function resolveAddonOrigin(identifier?: string | null): AddonOriginTag {
  if (!identifier) return "custom";
  const trimmed = identifier.trim();
  const exact = ORIGIN_CACHE.get(trimmed);
  if (exact) return exact;
  const lower = trimmed.toLowerCase();
  const lowerMatch = ORIGIN_CACHE.get(lower);
  if (lowerMatch) return lowerMatch;
  return ORIGIN_CACHE.get(markOf(trimmed)) ?? "custom";
}

// Notes of an older version hold the addresses themselves.
const olderNotes = [STORAGE_KEY_STREMIO, STORAGE_KEY_NUVIO].filter((key) => {
  const noted = readDescriptorList(key) as { url?: unknown; id?: unknown }[];
  if (noted.every((addon) => FINGERPRINT.test(textOf(addon.url) ?? "none"))) return false;
  const without = noted.map((addon) => noteOf(textOf(addon.url), textOf(addon.id)));
  writeDescriptorList(key, without);
  // That version did not note whose they are.
  if (key === STORAGE_KEY_STREMIO) localStorage.removeItem(STORAGE_KEY_STREMIO_OWNER);
  return true;
});
if (olderNotes.length > 0)
  recomputeOrigins(readDescriptorList(STORAGE_KEY_STREMIO), readDescriptorList(STORAGE_KEY_NUVIO));
