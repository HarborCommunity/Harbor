import { anilistRequest } from "@/lib/anilist/client";
import { activeProfileId } from "@/lib/active-profile-id";
import { getSession } from "@/lib/anilist/session";
import type { MediaListStatus } from "@/lib/anilist/types";
import { setItemOrThrow } from "@/lib/storage-recovery";
import type { EBook, RawEBook } from "./api";
import { mapEBook } from "./api";

/** What somebody says of a book. */
type Said = { status?: MediaListStatus; progress?: number; progressVolumes?: number };

export type EBookTracking = {
  entryId?: number;
  status: MediaListStatus;
  progress: number;
  progressVolumes: number;
  sync: "local" | "pending" | "synced";
  /** What of it the account has not been told yet. */
  said?: Said;
  /** Who made a change that waits, and for which AniList account if they were signed in. */
  by?: string;
  account?: number;
};

export type EBookListGroup = {
  status: MediaListStatus;
  entries: Array<{ ebook: EBook; tracking: EBookTracking }>;
};

const KEY = "harbor.ebook.tracking.v1";
const LEGACY_KEY = "harbor.novel.tracking.v1";
const DEFAULT: EBookTracking = {
  status: "PLANNING",
  progress: 0,
  progressVolumes: 0,
  sync: "local",
};

const ENTRY = `query ($id: Int) {
  Media(id: $id, type: MANGA) {
    mediaListEntry { id status progress progressVolumes }
  }
}`;

const SAVE = `mutation ($mediaId: Int, $status: MediaListStatus, $progress: Int, $progressVolumes: Int) {
  SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress, progressVolumes: $progressVolumes) {
    id status progress progressVolumes
  }
}`;

const COLLECTION = `query ($userId: Int) {
  MediaListCollection(userId: $userId, type: MANGA) {
    lists {
      status
      isCustomList
      entries {
        id status progress progressVolumes
        media {
          id title { english romaji native }
          coverImage { extraLarge large }
          bannerImage description(asHtml: false) startDate { year }
          status genres chapters volumes averageScore siteUrl format
          staff(perPage: 10, sort: RELEVANCE) { edges { role node { name { full } } } }
        }
      }
    }
  }
}`;

function all(): Record<string, EBookTracking> {
  try {
    const stored = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY) ?? "{}";
    if (!localStorage.getItem(KEY) && stored !== "{}") localStorage.setItem(KEY, stored);
    return JSON.parse(stored) as Record<string, EBookTracking>;
  } catch {
    return {};
  }
}

function persist(id: string, value: EBookTracking): EBookTracking {
  setItemOrThrow(KEY, JSON.stringify({ ...all(), [id]: value }));
  window.dispatchEvent(new CustomEvent("harbor:ebook-tracking", { detail: id }));
  return value;
}

export function getEBookTracking(id: string): EBookTracking {
  return { ...DEFAULT, ...all()[id] };
}

export async function fetchEBookTracking(ebook: EBook): Promise<EBookTracking> {
  if (!ebook.anilistId || !getSession()) return getEBookTracking(ebook.id);
  const data = await anilistRequest<{
    Media: { mediaListEntry: Omit<EBookTracking, "sync"> | null } | null;
  }>(ENTRY, { id: ebook.anilistId });
  const entry = data.Media?.mediaListEntry;
  return entry ? persist(ebook.id, { ...entry, sync: "synced" }) : getEBookTracking(ebook.id);
}

/** What waits of a book. Entries of older versions do not say it, and have a 0 where nothing was known. */
function waitingOf({ said, status, progress, progressVolumes }: EBookTracking): Said {
  if (said) return said;
  if (status !== "COMPLETED") return { status, progress, progressVolumes };
  return {
    status,
    ...(progress > 0 && { progress }),
    ...(progressVolumes > 0 && { progressVolumes }),
  };
}

async function tell(id: string, mediaId: number, said: Said): Promise<EBookTracking> {
  const data = await anilistRequest<{ SaveMediaListEntry: Omit<EBookTracking, "sync"> }>(SAVE, {
    mediaId,
    ...said,
  });
  return persist(id, { ...data.SaveMediaListEntry, sync: "synced" });
}

/**
 * The account is told only what somebody has just said. What this PC knows besides can be old, or a 0
 * where nothing is known, and would go over the real place there.
 */
export async function saveEBookTracking(ebook: EBook, patch: Said): Promise<EBookTracking> {
  const before = all()[ebook.id];
  const known = { ...DEFAULT, ...before, ...patch };
  if (!ebook.anilistId) return persist(ebook.id, { ...known, sync: "local" });
  const by = activeProfileId();
  const account = getSession()?.userId;
  const isTheirs =
    before?.sync === "pending" &&
    (before.account ?? account) === account &&
    (before.by ?? by) === by;
  const said = { ...(isTheirs && waitingOf(before)), ...patch };
  persist(ebook.id, { ...known, said, sync: "pending", by, account });
  if (!getSession()) return getEBookTracking(ebook.id);
  return tell(ebook.id, ebook.anilistId, said);
}

export async function flushPendingEBookTracking(): Promise<void> {
  const profile = activeProfileId();
  const account = getSession()?.userId;
  if (!account) return;
  for (const id of Object.keys(all())) {
    // It can have been marked anew and sent while another one was on its way.
    const tracking = all()[id];
    if (tracking?.sync !== "pending" || !id.startsWith("anilist:")) continue;
    if ((tracking.by ?? profile) !== profile || (tracking.account ?? account) !== account) continue;
    if (activeProfileId() !== profile || getSession()?.userId !== account) return;
    const anilistId = Number(id.slice(8));
    if (!anilistId) continue;
    await tell(id, anilistId, waitingOf(tracking)).catch(() => {});
  }
}

export async function fetchEBookListCollection(userId: number): Promise<EBookListGroup[]> {
  const data = await anilistRequest<{
    MediaListCollection: {
      lists: Array<{
        status: MediaListStatus | null;
        isCustomList: boolean;
        entries: Array<{
          id: number;
          status: MediaListStatus;
          progress: number;
          progressVolumes: number;
          media: RawEBook & { format: string | null };
        }>;
      }>;
    } | null;
  }>(COLLECTION, { userId });
  const tracked = all();
  const groups = (data.MediaListCollection?.lists ?? [])
    .filter((list) => !list.isCustomList && list.status)
    .map((list) => ({
      status: list.status!,
      entries: list.entries
        .filter((entry) => entry.media.format === "NOVEL")
        .map((entry) => {
          const ebook = mapEBook(entry.media);
          const tracking: EBookTracking = {
            entryId: entry.id,
            status: entry.status,
            progress: entry.progress,
            progressVolumes: entry.progressVolumes,
            sync: "synced",
          };
          if (tracked[ebook.id]?.sync !== "pending") tracked[ebook.id] = tracking;
          return { ebook, tracking };
        }),
    }))
    .filter((group) => group.entries.length > 0);
  setItemOrThrow(KEY, JSON.stringify(tracked));
  return groups;
}
