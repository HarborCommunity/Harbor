import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import React from "react";
import { createRoot } from "react-dom/client";
import { MusicArtistLink } from "../src/components/music/music-artist-link";
import { MusicNavigateProvider } from "../src/components/music/music-navigate";
import { albumArtist } from "../src/lib/music/album-artist";
import { parseMusicDiscoveryChart } from "../src/lib/music/discovery";
import { getMusicDestinations, recordMusicDestination } from "../src/lib/music/recent-destinations";
import type { MusicCatalogItem } from "../src/lib/music/types";

const album = (artistId?: string | null) =>
  ({
    kind: "album",
    id: "deezer:album:1",
    connectorId: "catalog",
    title: "Standing Next to You",
    artist: "Jung Kook",
    artwork: "",
    artistId,
  }) as MusicCatalogItem;

test("an album names the page of its artist only where its provider does", () => {
  assert.deepEqual(albumArtist(album("deezer:artist:9172904")), {
    id: "deezer:artist:9172904",
    connectorId: "catalog",
    name: "Jung Kook",
    exact: true,
  });
  assert.equal(albumArtist(album()), undefined);
  assert.equal(albumArtist(album(null)), undefined);
  const track = { ...album("deezer:artist:9172904"), kind: "track" } as unknown as MusicCatalogItem;
  assert.equal(albumArtist(track), undefined);
});

test("a click on the artist opens the named page and a guest is looked up by name", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const page = albumArtist(album("deezer:artist:9172904"));
  const calls: unknown[][] = [];
  const goToArtist = (...args: unknown[]) => void calls.push(args);
  const root = createRoot(document.querySelector("#root")!);
  const click = async (name: string, known = page) => {
    await React.act(async () =>
      root.render(
        <MusicNavigateProvider value={{ goToArtist, goToAlbum: () => {} }}>
          <MusicArtistLink name={name} page={known} />
        </MusicNavigateProvider>,
      ),
    );
    const buttons = [...document.querySelectorAll("button")];
    await React.act(async () => buttons.at(-1)!.click());
    return calls.at(-1);
  };
  try {
    assert.deepEqual(await click("Jung Kook"), ["Jung Kook", undefined, page]);
    assert.deepEqual(await click("Jung Kook feat. Usher"), ["Usher", undefined, undefined]);
  } finally {
    await React.act(async () => root.unmount());
    dom.window.close();
  }
});

test("an album of a genre chart names the page of its artist", () => {
  const entry = (artist: object) => ({
    id: 1,
    title: "Seven",
    artist,
    album: { id: 2, title: "Golden" },
  });
  const ids = (artist: object) =>
    parseMusicDiscoveryChart([entry(artist)]).albums.map((item) => item.artistId);
  assert.deepEqual(ids({ id: 9172904, name: "Jung Kook" }), ["deezer:artist:9172904"]);
  assert.deepEqual(ids({ name: "Jung Kook" }), [undefined]);
});

test("opening an album again under its new artist leaves one entry", () => {
  const open = (artist: string) =>
    recordMusicDestination({
      kind: "album",
      id: "deezer:album:1",
      connectorId: "catalog",
      name: "Watch The Throne",
      artist,
      artwork: "",
    });
  open("Kanye West");
  open("JAY-Z");
  assert.deepEqual(
    getMusicDestinations().map((entry) => entry.artist),
    ["JAY-Z"],
  );
});
