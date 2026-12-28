import { credentialFreeBase } from "./sources/suwayomi/base-url";

/** Sentinel meaning "no language restriction". */
export const ALL_LANGS = "*";

const STORAGE_KEY = "harbor.manga.langfilter.v1";

let revision = 0;
const listeners = new Set<() => void>();

export function mangaLangFilterRevision(): number {
  return revision;
}

function storageKey(serverBase?: string): string {
  if (!serverBase) return STORAGE_KEY;
  return `${STORAGE_KEY}:${credentialFreeBase(serverBase)}`;
}

/** Moves a choice kept under another spelling of the address, which can have a login in it. */
function moveToKey(key: string): void {
  if (key === STORAGE_KEY) return;
  const prefix = `${STORAGE_KEY}:`;
  const older = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(
    (k): k is string =>
      !!k?.startsWith(prefix) && k !== key && storageKey(k.slice(prefix.length)) === key,
  );
  for (const k of older) {
    const value = localStorage.getItem(k);
    if (value != null && localStorage.getItem(key) == null) localStorage.setItem(key, value);
    localStorage.removeItem(k);
  }
}

/** Fresh servers default to "All languages". */
const NEW_SERVER_DEFAULT: string[] = [ALL_LANGS];

export function loadMangaLangFilter(serverBase?: string): string[] {
  try {
    const key = storageKey(serverBase);
    if (localStorage.getItem(key) == null) moveToKey(key);
    const raw = localStorage.getItem(key);
    if (!raw) return [...NEW_SERVER_DEFAULT];
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return [...NEW_SERVER_DEFAULT];
    const langs = arr.filter((v): v is string => typeof v === "string" && v.trim() !== "");
    return langs.length > 0 ? langs : [ALL_LANGS];
  } catch {
    return [...NEW_SERVER_DEFAULT];
  }
}

export function saveMangaLangFilter(langs: string[], serverBase?: string): void {
  try {
    localStorage.setItem(storageKey(serverBase), JSON.stringify(langs));
  } catch {
    return;
  }
  revision++;
  for (const cb of listeners) cb();
}

export function subscribeMangaLangFilter(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

const AGNOSTIC_LANGS = new Set(["multi", "all"]);

export function isAgnosticLang(lang?: string): boolean {
  return !!lang && AGNOSTIC_LANGS.has(lang.toLowerCase());
}

export function langFilterMatches(filter: string[], lang?: string): boolean {
  if (filter.includes(ALL_LANGS)) return true;
  if (!lang) return false;
  const normalized = lang.toLowerCase();
  if (AGNOSTIC_LANGS.has(normalized)) return true;
  return filter.some((f) => f.toLowerCase() === normalized);
}
