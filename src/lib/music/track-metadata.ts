import { invoke } from "@tauri-apps/api/core";
import { onAnotherPerson } from "@/lib/who-is-there";
import { whoIsThere } from "@/lib/active-profile-id";
import { durableRemoveItem, durableSetItem, readDurableItem } from "@/lib/durable-store";
import { isAndroid } from "@/lib/platform";
import type { MusicTrack } from "./types";

type CreditInput = Pick<MusicTrack, "artist" | "title"> &
  Partial<Pick<MusicTrack, "id" | "connectorId" | "album">> & {
    collectionOrigin?: Partial<NonNullable<MusicTrack["collectionOrigin"]>>;
  };

const comparable = (name: string) => name.trim().replace(/\s+/gu, " ").toLowerCase();

function recordingTitle(title: string, artist: string): string {
  const name = comparable(artist);
  if (!name) return title;
  const matches: string[] = [];
  for (const separator of title.matchAll(/\s+[-–—]\s+/gu)) {
    const left = title.slice(0, separator.index).trim();
    const right = title.slice(separator.index + separator[0].length).trim();
    if (!left || !right) return title;
    if (comparable(left) === name) matches.push(right);
    if (comparable(right) === name) matches.push(left);
  }
  const [candidate] = matches;
  if (
    matches.length !== 1 ||
    /^(?:\(?live\)?|remaster(?:ed)?|remix|instrumental|acoustic|radio edit)(?:\s|$)/i.test(
      candidate,
    )
  )
    return title;
  return candidate;
}

function automaticCredit(track: CreditInput) {
  const artist = track.collectionOrigin?.artist?.trim() || track.artist || "";
  const title = track.collectionOrigin?.title?.trim() || track.title || "";
  return { title: recordingTitle(title, artist), artist, album: track.album };
}

export type TrackEdit = { title: string; artist: string; album: string };
const prefix = "harbor.music.track-metadata.v1:";
const listeners = new Set<() => void>();
const originals = new WeakMap<CreditInput, CreditInput>();
let revision = 0;

function keyFor(track: CreditInput) {
  const entry = track.collectionOrigin?.id ? track.collectionOrigin : track;
  return prefix + JSON.stringify([whoIsThere(), entry.connectorId ?? "", entry.id]);
}

function readEdit(key: string): TrackEdit | null {
  try {
    const raw = readDurableItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (
      typeof value?.title === "string" &&
      value.title.trim() &&
      typeof value.artist === "string" &&
      value.artist.trim() &&
      typeof value.album === "string"
    )
      return { title: value.title, artist: value.artist, album: value.album };
  } catch {
    // Missing storage or one corrupt edit must not prevent playback.
  }
  return null;
}

export function playbackCredit(track: CreditInput) {
  const original = originals.get(track) ?? track;
  const key = keyFor(original);
  return { key, automatic: automaticCredit(original), edit: original.id ? readEdit(key) : null };
}

export function trackMetadata(track: CreditInput) {
  const { edit, automatic } = playbackCredit(track);
  return edit ?? automatic;
}

export function originalTrack<T extends MusicTrack>(track: T): T {
  return (originals.get(track) ?? track) as T;
}

// A projection for rendering and lookups only. Keep the original for queue and provider writes.
export function effectiveTrack<T extends MusicTrack>(track: T): T {
  const original = originalTrack(track);
  const credit = trackMetadata(original);
  const origin = original.collectionOrigin;
  if (
    original.title === credit.title &&
    original.artist === credit.artist &&
    original.album === credit.album &&
    (!origin || (origin.title === credit.title && origin.artist === credit.artist))
  )
    return original;
  const view = {
    ...original,
    ...credit,
    ...(origin && { collectionOrigin: { ...origin, title: credit.title, artist: credit.artist } }),
  };
  originals.set(view, original);
  return view;
}

let stopPerson: (() => void) | undefined;
export function subscribeTrackMetadata(listener: () => void) {
  if (!listeners.size && typeof window !== "undefined") stopPerson = onAnotherPerson(notify);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stopPerson?.();
      stopPerson = undefined;
    }
  };
}
export const metadataRevision = () => revision;
function notify() {
  revision++;
  for (const listener of listeners) listener();
}
if (typeof window !== "undefined")
  window.addEventListener?.("storage", (event) => {
    if (event.key === null || event.key.startsWith(prefix)) notify();
  });

export async function saveTrackMetadata(track: MusicTrack, fields: TrackEdit | null) {
  const key = keyFor(track);
  const edit = fields && {
    title: fields.title.trim(),
    artist: fields.artist.trim(),
    album: fields.album.trim(),
  };
  if (!track.id || (edit && (!edit.title || !edit.artist)))
    throw new Error("Invalid track metadata");
  if (edit) durableSetItem(key, JSON.stringify(edit));
  else durableRemoveItem(key);
  notify();
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window && !isAndroid())
    await invoke("music_update_track_credit", { key, edit });
}
