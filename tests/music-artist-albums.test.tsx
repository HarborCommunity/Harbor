import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSource } from "./helpers/load-source";

const noop = () => null;
const stubs = new Proxy({}, { get: () => noop });
const mocks = new Proxy(
  {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/i18n": { useT: () => (key: string) => key, useUiLanguage: () => "en" },
    "@/lib/music/artist-blocks": { useBlockedArtistFilter: (tracks: unknown) => tracks },
    "@/lib/music/use-music-playback": { useMusicPlayback: () => ({}) },
    "@/lib/music/use-recording-profile": { useRecordingProfile: () => ({}) },
    "@/components/music/music-track-menu": { useMusicTrackContextMenu: () => ({}) },
    "@/components/music/music-playlist-picker": { useMusicPlaylistPicker: () => ({}) },
    "@/components/music/music-navigate": { useMusicNavigate: () => ({}) },
    "@/components/music/music-artist-filmography": { MusicArtistFilmography: () => "TMDB" },
    "@/components/music/music-catalog-row": {
      MusicCatalogRow: ({ row }) => row.items.map((item) => item.id).join(","),
    },
  },
  {
    has: () => true,
    get: (target, key) => Reflect.get(target, key) ?? stubs,
  },
);
const { MusicDetail } = loadSource(
  "src/views/music/music-detail.tsx",
  mocks,
) as typeof import("../src/views/music/music-detail");
function render(section: string, props = {}) {
  const detail = {
    item: {
      kind: "artist" as const,
      connectorId: "soundcloud",
      id: "soundcloud:artist:42",
      name: "Example",
      artwork: "",
    },
    tracks: [],
    rows: [],
    loading: false,
    error: "",
    view: { section, query: "", sort: "default" },
    ...props,
  };
  return renderToStaticMarkup(
    <MusicDetail
      detail={detail}
      onBack={noop}
      onPlay={noop}
      onOpen={noop}
      onRetry={noop}
      onLoadMore={noop}
      onLoadMoreReleases={noop}
      onWatch={noop}
      onVideo={noop}
      onArtistSearch={noop}
      onViewChange={noop}
    />,
  );
}
test("the Albums tab shows a music empty state and leaves filmography in All", () => {
  assert.match(render("all"), /TMDB/);
  const albums = render("albums");
  assert.equal(albums.includes("TMDB"), false);
  assert.match(albums, /music.row.emptyRow/);
});

test("album loading and failures are independent of track and discovery requests", () => {
  const pending = render("albums", {
    releasesLoading: true,
    error: "track failure",
    rowsError: "discovery failure",
  });
  assert.doesNotMatch(pending, /music.row.emptyRow|failure/);
  const failed = render("albums", { releasesError: "album failure" });
  assert.match(failed, /album failure/);
  assert.match(failed, /common.retry/);
  assert.doesNotMatch(failed, /music.row.emptyRow/);
  const page = render("albums", { releaseCursor: "next", releases: [] });
  assert.match(page, /music.library.loadMore/);
  assert.doesNotMatch(page, /music.row.emptyRow/);
});

test("provider album pages deduplicate ids, keep distinct editions and open the chosen release", async () => {
  for (const connectorId of ["soundcloud", "spotify", "youtube"]) {
    const profile = { id: "42", connectorId, name: "Example" };
    const album = {
      kind: "album" as const,
      connectorId,
      id: "release-1",
      title: "Album",
      artist: profile.name,
      artwork: "",
      trackCount: 1,
    };
    const second = { ...album, id: "release-2" };
    const api = loadSource("src/views/music/music-detail-data.ts", {
      "@/lib/music/search-artists": {},
      "@/lib/music/artist-credit": {},
      "@/lib/music/artist-authority": {},
      "@/lib/music/recording-profile": {},
      "@/lib/music/artist-rarities": {},
      "@/components/music/music-connections/connection-row": {},
      "./music-band-types": {},
      "@/lib/music/catalog": {
        artistCatalog: async (artist: unknown, kind: string, cursor?: string) => {
          assert.equal(artist, profile);
          assert.equal(kind, "albums");
          return {
            items: cursor
              ? [album, second, second]
              : [
                  album,
                  { kind: "playlist", id: "other", connectorId },
                  { ...album, id: "wrong", connectorId: "other" },
                ],
            nextCursor: "next",
          };
        },
        albumTracks: async (release: unknown) => {
          assert.equal(release, second);
          return [{ id: "track" }];
        },
      },
    }) as typeof import("../src/views/music/music-detail-data");
    const first = await api.loadArtistReleases(profile);
    assert.deepEqual(first.releases, [album]);
    const next = await api.loadArtistReleases(profile, first.releaseCursor, first.releases);
    assert.deepEqual(next.releases, [album, second]);
    assert.equal(next.releaseCursor, null);
    const output = render("albums", {
      releases: next.releases,
      rowsLoading: true,
      error: "track failure",
    });
    assert.match(output, /release-1,release-2/);
    assert.doesNotMatch(output, /TMDB|track failure|music.row.emptyRow/);
    assert.deepEqual((await api.loadDetailTracks(next.releases[1])).tracks, [{ id: "track" }]);
  }
});
