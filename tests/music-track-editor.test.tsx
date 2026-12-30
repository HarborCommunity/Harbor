import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { JSDOM } from "jsdom";
import { loadSource } from "./helpers/load-source";
import * as metadata from "../src/lib/music/track-metadata";
import * as hooks from "../src/lib/music/use-track-metadata";
import * as person from "../src/lib/who-is-there";
import * as profiles from "../src/lib/active-profile-id";
import * as modal from "../src/components/modal-shell";

const song = {
  kind: "track" as const,
  connectorId: "soundcloud",
  id: "123",
  title: "Gardenia - Malice Mizer",
  artist: "Malice Mizer",
  album: "Original",
  artwork: "",
  durationLabel: "3:00",
  durationSeconds: 180,
};
const nothing = () => null;
const icons = new Proxy({}, { get: () => nothing });
const common = {
  react: React,
  "react/jsx-runtime": jsx,
  "@/lib/i18n": { useT: () => (key: string) => key, useUiLanguage: () => "pt" },
  "@/lib/music/use-track-metadata": hooks,
  "@/lib/music/track-metadata": metadata,
  "@/components/icons/music-icons": icons,
  "@/lib/music/player": {},
  "@/lib/music/use-track-liked": { useMusicTrackLiked: () => false },
};
const editor = loadSource("src/components/music/music-track-editor.tsx", {
  ...common,
  "@/components/modal-shell": modal,
  "@/lib/who-is-there": person,
  "@/lib/active-profile-id": profiles,
}) as typeof import("../src/components/music/music-track-editor");
const menu = loadSource("src/components/music/music-track-menu.tsx", {
  ...common,
  "lucide-react": icons,
  "./music-track-editor": editor,
  "@/components/icons/more-like-this-icon": icons,
  "@/components/anchored-menu": { AnchoredMenu: ({ open, children }) => (open ? children : null) },
  "@/lib/music/navigation": {},
  "@/lib/music/playback-origin": {
    getMusicPlaybackOrigin: nothing,
    musicOriginName: nothing,
    musicTitleTarget: () => ({ kind: "album" }),
  },
  "./music-navigate": { useMusicNavigate: () => ({}) },
  "./use-artist-credits": { useArtistCredits: () => [] },
  "@/lib/listen-together/provider": { useListenTogether: () => ({ followingQueue: false }) },
  "@/lib/listen-together/queue": {},
}) as typeof import("../src/components/music/music-track-menu");
const artist = { MusicArtistLink: ({ name }) => <span>{name}</span> };
const { MusicTrackRow } = loadSource("src/components/music/music-track-row.tsx", {
  ...common,
  "./music-track-menu": menu,
  "@/lib/music/use-track-playback-state": { useTrackPlaybackState: () => ({}) },
  "./music-artist-link": artist,
  "@/components/music/music-cover-card": icons,
  "@/components/poster": icons,
  "./music-media-badge": icons,
  "./music-track-labels": icons,
  "./music-playlist-chip": icons,
  "./music-like-burst.css": {},
  "./music-track-row.css": {},
}) as typeof import("../src/components/music/music-track-row");
const { useRecordingProfile } = loadSource("src/lib/music/use-recording-profile.ts", {
  react: React,
  "./track-metadata": metadata,
  "./use-track-metadata": hooks,
  "./recording-profile": {
    loadRecordingProfile: async () => ({
      catalogTrack: { title: "Stale catalogue", artist: "Other" },
      album: { title: "Catalogue album" },
    }),
  },
}) as typeof import("../src/lib/music/use-recording-profile");
const searches: string[] = [];
let finishFirst: () => void;
const { useTrackDetailRows } = loadSource("src/views/music/use-track-detail-rows.ts", {
  ...common,
  "@/components/music/music-connections/connection-row": { errorText: String },
  "./music-detail-data": {
    loadDetailRows: async (track: typeof song) => {
      searches.push(track.artist);
      if (searches.length === 1)
        await new Promise<void>((resolve) => {
          finishFirst = resolve;
        });
      return { rows: [{ id: "song-artists", title: track.artist, items: [] }], rowsError: "" };
    },
  },
}) as typeof import("../src/views/music/use-track-detail-rows");
const { MusicDetail } = loadSource(
  "src/views/music/music-detail.tsx",
  new Proxy(
    {
      ...common,
      "@/components/music/music-catalog-row": {
        MusicCatalogRow: ({ row }) => <aside>{row.title}</aside>,
      },
      "@/components/music/music-track-menu": menu,
      "@/components/music/music-artist-link": artist,
      "@/lib/music/use-music-playback": { useMusicPlayback: () => ({}) },
      "@/lib/music/use-recording-profile": { useRecordingProfile },
      "@/lib/music/artist-blocks": { useBlockedArtistFilter: (tracks) => tracks },
      "@/components/music/music-action-feedback": {
        useMusicActionReceipt: () => ({}),
        MusicActionGlyph: nothing,
      },
      "@/components/music/music-navigate": { useMusicNavigate: () => ({}) },
      "@/components/music/music-playlist-picker": { useMusicPlaylistPicker: () => ({}) },
      "@/components/music/music-collection-controls": {
        MusicCollectionControls: ({ extra }) => extra,
      },
    },
    { has: () => true, get: (obj, key) => Reflect.get(obj, key) ?? icons },
  ),
) as typeof import("../src/views/music/music-detail");

function Fixture() {
  const { display } = useRecordingProfile({ ...song, album: undefined });
  const [detail, setDetail] = React.useState<
    import("../src/views/music/music-detail").MusicDetailState | null
  >({
    item: song,
    tracks: [song],
    rows: [],
    loading: false,
    error: "",
    rowsLoading: true,
  });
  useTrackDetailRows(detail, setDetail);
  return (
    <>
      <MusicDetail
        detail={detail!}
        onBack={nothing}
        onPlay={nothing}
        onOpen={nothing}
        onRetry={nothing}
        onLoadMore={nothing}
        onLoadMoreReleases={nothing}
        onWatch={nothing}
        onVideo={nothing}
        onArtistSearch={nothing}
        onViewChange={nothing}
      />
      <MusicTrackRow track={song} onPlay={nothing} />
      <output>
        {display?.title}|{display?.artist}|{display?.album}
      </output>
      <editor.MusicTrackEditor />
    </>
  );
}

test("the accessible track menu edits mounted details, list and player, cancels drafts and restores credits", async () => {
  const dom = new JSDOM("<div id='app'></div>", {
    pretendToBeVisual: true,
    url: "https://fixture.invalid",
  });
  const { window } = dom;
  window.matchMedia = () => ({ matches: true }) as MediaQueryList;
  const globals = {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.fromEntries(Object.keys(globals).map((key) => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("app")!);
  const click = async (button: HTMLElement) => React.act(async () => button.click());
  const action = (key: string) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === key)!;
  const open = async () => {
    const trigger = document.querySelector<HTMLButtonElement>('header [aria-haspopup="menu"]')!;
    await click(trigger);
    const button = action("music.metadata.edit");
    assert.equal(button.getAttribute("role"), "menuitem");
    await click(button);
    assert.equal(document.querySelector('[role="dialog"]')?.getAttribute("aria-modal"), "true");
    return [...document.querySelectorAll("input")].filter((input) => input.closest("form"));
  };
  const fill = async (input: HTMLInputElement, value: string) =>
    React.act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(
        input,
        value,
      );
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  const check = (title: string, artist: string, album: string) => {
    assert.equal(document.querySelector("h1")?.textContent, title);
    assert.equal(document.querySelector(".music-track-title button")?.textContent, title);
    assert.ok(document.querySelector(".music-detail-meta")?.textContent?.includes(artist));
    assert.ok(document.querySelector(".music-detail-facts")?.textContent?.includes(album));
    assert.equal(
      document.querySelector("output")?.textContent,
      [title, artist, album === "Original" ? "Catalogue album" : album].join("|"),
    );
  };
  const finish = async (key: string) => {
    await click(action(key));
    await React.act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    assert.equal(document.querySelector('[role="dialog"]'), null);
  };
  try {
    await React.act(async () => root.render(<Fixture />));
    check("Gardenia", song.artist, "Original");
    assert.deepEqual(searches, [song.artist]);
    const draft = await open();
    assert.deepEqual(
      draft.map((field) => field.value),
      ["Gardenia", song.artist, "Original"],
    );
    await fill(draft[0], "Draft");
    await finish("common.cancel");
    check("Gardenia", song.artist, "Original");
    const [title, artist, album] = await open();
    await fill(title, "  ");
    assert.ok(action("music.playlist.save").disabled);
    await fill(title, "Gardenia - Band");
    await fill(artist, "Band");
    await fill(album, "Second");
    await finish("music.playlist.save");
    check("Gardenia - Band", "Band", "Second");
    assert.deepEqual(searches, [song.artist, "Band"]);
    await React.act(async () => finishFirst());
    assert.equal(document.querySelector("aside")?.textContent, "Band");
    await open();
    await finish("music.metadata.restore");
    assert.deepEqual(searches, [song.artist, "Band", song.artist]);
    assert.equal(document.querySelector("aside")?.textContent, song.artist);
    check("Gardenia", song.artist, "Original");
  } finally {
    await React.act(async () => root.unmount());
    Object.assign(globalThis, previous);
    window.close();
  }
});
