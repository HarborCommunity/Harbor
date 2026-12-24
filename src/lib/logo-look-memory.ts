import { measureLogo, type LogoLook, type LogoRepair } from "@/lib/logo-look";
import { logoBytes, readLogoPixels } from "@/lib/logo-pixels";
import { isPinnedLogo } from "@/lib/title-logo";

const STORAGE_KEY = "harbor:logo-looks";
const KEPT = 800;
const SAVE_AFTER_MS = 2000;
const OTHERS_TRIED = 4;

/** width, height, left, right, top, bottom, repair */
type Kept = [number, number, number, number, number, number, LogoRepair?];

/** Which picture to show for a logo, and what is known of it. `look` is null when it cannot be measured. */
export type SettledLogo = { src: string; look: LogoLook | null };

let looks: Map<string, LogoLook | null> | null = null;
const others = new Map<string, string[]>();
const running = new Map<string, Promise<LogoLook | null>>();
let queue: Promise<unknown> = Promise.resolve();
let saving = false;

function unpack(kept: unknown): LogoLook | null {
  if (!Array.isArray(kept) || !kept.slice(0, 6).every(Number.isFinite) || kept.length < 6) {
    return null;
  }
  const [width, height, left, right, top, bottom, repair] = kept as Kept;
  return { width, height, left, right, top, bottom, ...(repair ? { repair } : {}) };
}

function known(): Map<string, LogoLook | null> {
  if (looks) return looks;
  looks = new Map();
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    for (const [src, value] of Object.entries(kept)) {
      const look = unpack(value);
      if (look) looks.set(src, look);
    }
  } catch {
    looks.clear();
  }
  return looks;
}

function save(): void {
  if (saving) return;
  saving = true;
  setTimeout(() => {
    saving = false;
    const share = (value: number) => Math.round(value * 1e4) / 1e4;
    const rows = [...known()].flatMap(([src, l]): [string, Kept][] => {
      if (!l || /^(data|blob):/.test(src)) return [];
      const row: Kept = [
        l.width,
        l.height,
        share(l.left),
        share(l.right),
        share(l.top),
        share(l.bottom),
      ];
      if (l.repair) row.push(l.repair);
      return [[src, row]];
    });
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(rows.slice(-KEPT))));
    } catch {
      /* full: it is measured again next time */
    }
  }, SAVE_AFTER_MS);
}

/** They come side by side but are measured one after the other, so that a page full of logos never does two in a frame. */
async function measure(src: string): Promise<LogoLook | null> {
  let look: LogoLook | null = null;
  try {
    const bytes = await logoBytes(src);
    const turn = queue.then(async () => {
      const pixels = await readLogoPixels(bytes);
      return pixels && measureLogo(pixels.data, pixels.width, pixels.height, pixels.natural);
    });
    queue = turn.catch(() => {});
    look = await turn;
  } catch {
    /* it is shown as it comes */
  }
  known().set(src, look);
  if (look) save();
  return look;
}

function lookOf(src: string): LogoLook | null | Promise<LogoLook | null> {
  const look = known().get(src);
  if (look !== undefined) return look;
  let job = running.get(src);
  if (!job) {
    job = measure(src).finally(() => running.delete(src));
    running.set(src, job);
  }
  return job;
}

function candidates(src: string): string[] {
  return isPinnedLogo(src) ? [] : (others.get(src) ?? []).slice(0, OTHERS_TRIED);
}

/** Other logos of the same title in the same language, best first, for when `src` cannot be read. */
export function noteOtherLogos(src: string, next: string[]): void {
  if (next.length) others.set(src, next);
}

/** On a light ground only the place of the drawing counts: dark is what reads there. */
const placesOnly = new WeakMap<LogoLook, LogoLook>();
function placeOnly(src: string, look: LogoLook | null): SettledLogo {
  if (look?.repair === undefined) return { src, look };
  let place = placesOnly.get(look);
  if (!place) placesOnly.set(look, (place = { ...look, repair: undefined }));
  return { src, look: place };
}

/** What is known without waiting; undefined while something still has to be measured. */
export function peekLogo(src: string, onDark = true): SettledLogo | undefined {
  const look = known().get(src);
  if (look === undefined) return undefined;
  if (!onDark) return placeOnly(src, look);
  if (look?.repair === undefined) return { src, look };
  for (const other of candidates(src)) {
    const next = known().get(other);
    if (next === undefined) return undefined;
    if (next && next.repair === undefined) return { src: other, look: next };
  }
  return { src, look };
}

export async function settleLogo(src: string, onDark = true): Promise<SettledLogo> {
  const look = await lookOf(src);
  if (!onDark) return placeOnly(src, look);
  if (look?.repair === undefined) return { src, look };
  for (const other of candidates(src)) {
    const next = await lookOf(other);
    if (next && next.repair === undefined) return { src: other, look: next };
  }
  return { src, look };
}
