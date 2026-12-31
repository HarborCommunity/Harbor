import { useSyncExternalStore } from "react";
import { currentAuthor, subscribeAuthor } from "@/lib/theme-auth";
import { emitTogetherInvite } from "@/lib/together/invite";
import { isPageVisible, onPageVisibleChange } from "@/lib/visibility";
import {
  acceptPartyInvite,
  declinePartyInvite,
  listPartyInvites,
  type PartyInvite,
  type PartyInviteList,
} from "./party-invites";

export type PartyInviteState = {
  authed: boolean;
  pending: PartyInvite[];
  recent: PartyInvite[];
  loading: boolean;
  error: string | null;
};

const POLL_MS = 30_000;

let state: PartyInviteState = {
  authed: !!currentAuthor(),
  pending: [],
  recent: [],
  loading: false,
  error: null,
};

const listeners = new Set<() => void>();
const openListeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;
let stopPolling: (() => void) | null = null;

function emit(): void {
  for (const fn of listeners) fn();
}

function setState(next: Partial<PartyInviteState>): void {
  state = { ...state, ...next };
  emit();
}

export function getPartyInviteState(): PartyInviteState {
  return state;
}

export function subscribePartyInvites(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function usePartyInvites(): PartyInviteState {
  return useSyncExternalStore(subscribePartyInvites, getPartyInviteState, getPartyInviteState);
}

function unexpired(invites: PartyInvite[]): PartyInvite[] {
  const now = Date.now();
  return invites.filter((invite) => !invite.expired && !(Date.parse(invite.expiresAt) <= now));
}

export function refreshPartyInvites(): Promise<void> {
  if (!currentAuthor()) {
    setState({ authed: false, pending: [], recent: [], loading: false });
    return Promise.resolve();
  }
  if (inFlight) return inFlight;
  setState({ authed: true, pending: unexpired(state.pending), loading: true });
  // What comes late for the account before is left out.
  const task: Promise<void> = listPartyInvites()
    .then((data: PartyInviteList) => {
      if (inFlight !== task) return;
      setState({
        pending: unexpired(data.pending ?? []),
        recent: data.recent ?? [],
        loading: false,
        error: null,
      });
    })
    .catch((err: unknown) => {
      if (inFlight !== task) return;
      setState({
        loading: false,
        pending: unexpired(state.pending),
        error: err instanceof Error ? err.message : "Could not load invitations.",
      });
    })
    .finally(() => {
      if (inFlight === task) inFlight = null;
    });
  inFlight = task;
  return task;
}

/** Opens the invitations panel. Nothing else in the app needs to know how it is shown. */
export function openPartyInvites(): void {
  for (const fn of openListeners) fn();
}

export function subscribePartyInvitesOpen(fn: () => void): () => void {
  openListeners.add(fn);
  return () => {
    openListeners.delete(fn);
  };
}

function upsert(invite: PartyInvite): void {
  const pending = state.pending.filter((i) => i.id !== invite.id);
  const recent = [invite, ...state.recent.filter((i) => i.id !== invite.id)].slice(0, 10);
  setState({ pending, recent });
}

export function declineInvite(id: string): Promise<void> {
  return declinePartyInvite(id).then((r) => upsert(r.invite));
}

/**
 * Accepts and hands the room to the Together provider. The invitation never joins a
 * party itself: `emitTogetherInvite` is the same entry point a deep link uses, so
 * there is one join path in the app and playback is not touched until the provider
 * decides to open it.
 */
export function acceptInvite(id: string): Promise<PartyInvite | null> {
  return acceptPartyInvite(id).then((r) => {
    upsert(r.invite);
    const relayUrl = r.join.relayUrl;
    const roomCode = r.join.roomCode;
    if (relayUrl && roomCode) emitTogetherInvite({ relayUrl, roomCode });
    return r.invite;
  });
}

// The bell discovers invitations through its own feed, even when this panel is closed.
export function startPartyInvitePolling(): () => void {
  if (stopPolling) return stopPolling;
  let timer: ReturnType<typeof setInterval> | undefined;
  const pause = () => {
    clearInterval(timer);
    timer = undefined;
    // A suspended request must neither block a fresh list nor restore expired invitations.
    inFlight = null;
    setState({ pending: unexpired(state.pending), loading: false });
  };
  const syncVisibility = () => {
    if (!isPageVisible()) return pause();
    if (timer !== undefined) return;
    void refreshPartyInvites();
    timer = setInterval(() => void refreshPartyInvites(), POLL_MS);
  };
  const unsubscribe = onPageVisibleChange(syncVisibility);
  stopPolling = () => {
    unsubscribe();
    pause();
    stopPolling = null;
  };
  syncVisibility();
  return stopPolling;
}

let account = currentAuthor()?.id;
subscribeAuthor(() => {
  const now = currentAuthor()?.id;
  // Explicit refreshes outside the panel also follow an account switch.
  const replaceRequest = now !== account && !!inFlight;
  if (now !== account) {
    inFlight = null;
    setState({ authed: !!now, pending: [], recent: [], loading: false, error: null });
  }
  account = now;
  if (now && (stopPolling ? isPageVisible() : replaceRequest)) void refreshPartyInvites();
});
