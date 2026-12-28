import { setItemWithRecovery } from "@/lib/storage-recovery";
import {
  activeMangaSourceId,
  listMangaSources,
  removeMangaSource,
  setActiveMangaSource,
  type MangaSource,
} from "@/lib/manga/sources";
import { forgetServerPageHeaders } from "@/lib/manga/plugins/adapter";
import {
  clearSuwayomiAuth,
  forgetSuwayomiServer,
  suwayomiAuthFor,
} from "@/lib/manga/sources/suwayomi/auth-registry";
import {
  addressLogin,
  credentialFreeBase,
  normalizeSuwayomiBase,
} from "@/lib/manga/sources/suwayomi/base-url";
import {
  SUWAYOMI_SERVERS_KEY,
  chooseServer,
  linkServerSource,
  serverInUse,
  sourceMatchesServer,
} from "@/lib/manga/sources/suwayomi/server-link";
import { notifySuwayomiSourcesChanged } from "@/lib/manga/sources/suwayomi/source-events";
import { configServer } from "@/lib/manga/sources/suwayomi/transport";
import type { SuwayomiAuth, SuwayomiServer } from "./types";

const SERVERS_KEY = SUWAYOMI_SERVERS_KEY;

const listeners = new Set<() => void>();

export function subscribeServers(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function notify(): void {
  for (const l of listeners) l();
}

function cleanBase(baseUrl: string): string {
  return normalizeSuwayomiBase(baseUrl) ?? baseUrl.trim().replace(/\/+$/, "");
}

function isValidBase(baseUrl: string): boolean {
  return /^https?:\/\/.+/i.test(cleanBase(baseUrl));
}

function normalizeAuth(auth?: SuwayomiAuth): SuwayomiAuth | undefined {
  const username = auth?.username.trim() ?? "";
  const password = auth?.password ?? "";
  if (!username && !password) return undefined;
  return { username, password };
}

/** A login typed into the address counts as the server's login, so it can be changed and removed. */
function splitLogin(
  baseUrl: string,
  auth?: SuwayomiAuth,
): Pick<SuwayomiServer, "baseUrl" | "auth"> {
  const clean = cleanBase(baseUrl);
  return { baseUrl: credentialFreeBase(clean), auth: normalizeAuth(auth) ?? addressLogin(clean) };
}

function serverId(baseUrl: string): string {
  return `suwa-${cleanBase(baseUrl)
    .replace(/[^a-z0-9]+/gi, "-")
    .toLowerCase()}`.slice(0, 80);
}

export function listServers(): SuwayomiServer[] {
  try {
    const raw = localStorage.getItem(SERVERS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((s) => s && typeof s.id === "string" && typeof s.baseUrl === "string")
      .map((s) => ({
        id: String(s.id),
        name: String(s.name ?? s.baseUrl),
        ...splitLogin(
          s.baseUrl,
          s.auth && typeof s.auth.username === "string"
            ? { username: String(s.auth.username), password: String(s.auth.password ?? "") }
            : undefined,
        ),
      }));
  } catch {
    return [];
  }
}

function write(list: SuwayomiServer[]): boolean {
  try {
    return setItemWithRecovery(SERVERS_KEY, JSON.stringify(list));
  } catch {
    return false;
  }
}

function serversAt(address: string): SuwayomiServer[] {
  return listServers().filter((s) => credentialFreeBase(s.baseUrl) === address);
}

/** Leaves an address the source and login of one server: with a login if any has one, the one in use first. */
function settleAddress(address: string): MangaSource | null {
  const before = suwayomiAuthFor(address);
  const saved = serversAt(address);
  const here = [...saved.filter((s) => s.id === activeServerId()), ...saved];
  const keeper = here.find((s) => s.auth) ?? here[0];
  const src = keeper ? linkServerSource(keeper) : null;
  if (src || !keeper) {
    for (const s of listMangaSources()) {
      if (s.kind !== "suwayomi" || s.id === src?.id) continue;
      if (sourceMatchesServer(s.baseUrl, address)) removeMangaSource(s.id);
    }
  }
  // Listing the sources reads their logins again, so this comes after them.
  if (keeper) {
    clearSuwayomiAuth(address);
    configServer(keeper);
  } else forgetSuwayomiServer(address);
  if (suwayomiAuthFor(address) !== before) {
    if (before) forgetServerPageHeaders(address, before);
    notifySuwayomiSourcesChanged(address);
  }
  return src;
}

export function getServer(id: string): SuwayomiServer | undefined {
  return listServers().find((s) => s.id === id);
}

export function addServer(
  name: string,
  baseUrl: string,
  auth?: SuwayomiAuth,
): SuwayomiServer | null {
  if (!isValidBase(baseUrl)) return null;
  const typed = splitLogin(baseUrl, auth);
  const id = serverId(typed.baseUrl);
  const server: SuwayomiServer = {
    id,
    name: name.trim() || new URL(typed.baseUrl).host,
    ...typed,
  };
  const rest = listServers().filter((s) => s.id !== id);
  if (!write([...rest, server])) return null;
  chooseServer(id);
  const src = settleAddress(server.baseUrl);
  if (src) setActiveMangaSource(src.id);
  notify();
  return server;
}

export function updateServer(
  id: string,
  patch: { name?: string; baseUrl?: string; auth?: SuwayomiAuth | null },
): SuwayomiServer | null {
  const list = listServers();
  const current = list.find((s) => s.id === id);
  if (!current) return null;
  if (patch.baseUrl != null && !isValidBase(patch.baseUrl)) return null;
  const typed = splitLogin(patch.baseUrl ?? current.baseUrl, patch.auth ?? undefined);
  const next: SuwayomiServer = {
    id: current.id,
    name: (patch.name ?? current.name).trim() || new URL(typed.baseUrl).host,
    baseUrl: typed.baseUrl,
    auth: typed.auth ?? (patch.auth === undefined ? current.auth : undefined),
  };
  if (!write(list.map((s) => (s.id === id ? next : s)))) return null;
  const activeSrc = activeMangaSourceId();
  const stale = listMangaSources().filter(
    (s) => s.kind === "suwayomi" && sourceMatchesServer(s.baseUrl, current.baseUrl),
  );
  const src = settleAddress(next.baseUrl);
  if (current.baseUrl !== next.baseUrl) settleAddress(current.baseUrl);
  if (src && stale.some((s) => s.id === activeSrc)) setActiveMangaSource(src.id);
  notify();
  return next;
}

export function removeServer(id: string): boolean {
  const target = getServer(id);
  const used = activeServerId();
  const remaining = listServers().filter((s) => s.id !== id);
  if (!write(remaining)) return false;
  if (target) settleAddress(target.baseUrl);
  if (used === id) setActiveServer(remaining[0]?.id ?? "");
  else notify();
  return true;
}

export function activeServerId(): string {
  return serverInUse(listServers());
}

export function activeServer(): SuwayomiServer | undefined {
  return getServer(activeServerId());
}

export function setActiveServer(id: string): void {
  chooseServer(id);
  const chosen = getServer(id);
  if (chosen && serversAt(chosen.baseUrl).length > 1) settleAddress(chosen.baseUrl);
  notify();
}
