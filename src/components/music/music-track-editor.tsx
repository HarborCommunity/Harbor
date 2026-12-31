import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { ModalShell, useModalExit } from "@/components/modal-shell";
import { whoIsThere } from "@/lib/active-profile-id";
import { useWhoIsThere } from "@/lib/who-is-there";
import { useT } from "@/lib/i18n";
import {
  originalTrack,
  playbackCredit,
  saveTrackMetadata,
  type TrackEdit,
} from "@/lib/music/track-metadata";
import type { MusicTrack } from "@/lib/music/types";

type Target = { track: MusicTrack; person: string; returnTo: HTMLElement | null };
let target: Target | null = null;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function snapshot() {
  return target;
}
function closeEditor() {
  const returnTo = target?.returnTo;
  target = null;
  for (const listener of listeners) listener();
  if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
}

// Rows can disappear while the menu closes or the user filters the list.
export function editTrackMetadata(track: MusicTrack) {
  target = {
    track: originalTrack(track),
    person: whoIsThere(),
    returnTo: document.activeElement instanceof HTMLElement ? document.activeElement : null,
  };
  for (const listener of listeners) listener();
}

export function MusicTrackEditor() {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  const person = useWhoIsThere();
  useEffect(() => {
    if (current && person !== current.person) closeEditor();
  }, [current, person]);
  return current && person === current.person ? <Editor target={current} /> : null;
}

function Editor({ target }: { target: Target }) {
  const t = useT();
  const heading = useId();
  const { closing, close } = useModalExit(closeEditor);
  const [initial] = useState(() => playbackCredit(target.track));
  const [fields, setFields] = useState<TrackEdit>(
    () => initial.edit ?? { ...initial.automatic, album: initial.automatic.album ?? "" },
  );
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  const valid = fields.title.trim() && fields.artist.trim();
  const commit = async (edit: TrackEdit | null) => {
    if (saving || closing || (edit && !valid) || target.person !== whoIsThere()) return;
    setSaving(true);
    try {
      await saveTrackMetadata(target.track, edit);
      close();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };
  const labels = {
    title: t("music.playlistTools.title"),
    artist: t("music.playlistTools.artist"),
    album: t("music.playlistTools.album"),
  };
  return (
    <ModalShell closing={closing} onDismiss={close} width={480} labelledBy={heading}>
      <form
        className="flex flex-col gap-4 overflow-y-auto p-6"
        onSubmit={(event) => {
          event.preventDefault();
          void commit(fields);
        }}
      >
        <div>
          <h2 className="text-xl font-semibold text-ink" id={heading} ref={title} tabIndex={-1}>
            {t("music.metadata.edit")}
          </h2>
          <p className="mt-1 text-sm text-ink-muted">{t("music.metadata.local")}</p>
        </div>
        {(["title", "artist", "album"] as const).map((field) => (
          <label key={field} className="flex flex-col gap-1 text-sm text-ink-muted">
            {labels[field]}
            <input
              type="text"
              data-tv-text-field
              required={field !== "album"}
              value={fields[field]}
              disabled={saving}
              onChange={(event) => setFields({ ...fields, [field]: event.target.value })}
              className="min-h-11 rounded-md bg-elevated px-3 text-base text-ink focus-visible:outline-2 focus-visible:outline-accent"
            />
          </label>
        ))}
        {failed && (
          <p role="alert" className="text-sm text-danger">
            {t("music.action.error")}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
          {initial.edit && (
            <button
              type="button"
              className="me-auto min-h-11 text-ink-muted hover:text-ink"
              disabled={saving}
              onClick={() => void commit(null)}
            >
              {t("music.metadata.restore")}
            </button>
          )}
          <button
            type="button"
            className="min-h-11 px-3 text-ink"
            disabled={saving}
            onClick={close}
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            className="min-h-11 rounded-full bg-ink px-5 font-semibold text-canvas disabled:opacity-50"
            disabled={!valid || saving}
          >
            {t("music.playlist.save")}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
