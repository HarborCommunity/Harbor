import assert from "node:assert/strict";
import test from "node:test";
import {
  absoluteNumberFor,
  absoluteNumberPastSeason,
  distinctAbsolute,
  seasonOffsets,
} from "../src/lib/episode-absolute";

test("offsets count regular episodes of earlier seasons and skip specials", () => {
  const offsets = seasonOffsets([
    [0, 5],
    [1, 12],
    [2, 10],
    [3, 8],
  ]);
  assert.equal(offsets.get(0), undefined);
  assert.equal(absoluteNumberFor(offsets, 1, 4), 4);
  assert.equal(absoluteNumberFor(offsets, 2, 1), 13);
  assert.equal(absoluteNumberFor(offsets, 3, 8), 30);
  assert.equal(absoluteNumberFor(offsets, 0, 2), undefined);
});

test("offsets follow season order regardless of input order", () => {
  const offsets = seasonOffsets([
    [3, 4],
    [1, 6],
    [2, 5],
  ]);
  assert.equal(absoluteNumberFor(offsets, 3, 1), 12);
});

test("seasons missing from the counts get no absolute number", () => {
  const offsets = seasonOffsets([[1, 10]]);
  assert.equal(absoluteNumberFor(offsets, 2, 1), undefined);
});

test("the label is only shown where the absolute number differs", () => {
  assert.equal(distinctAbsolute(5, 5), null);
  assert.equal(distinctAbsolute(17, 5), 17);
  assert.equal(distinctAbsolute(undefined, 5), null);
  assert.equal(distinctAbsolute(0, 5), null);
});

test("an absolute number that the season has itself is not given", () => {
  const videos = [
    ...[1, 2, 3].map((episode) => ({ season: 1, episode })),
    ...[1, 2, 3, 4, 5].map((number) => ({ season: 2, number })),
    { season: 0, episode: 90 },
  ];
  assert.equal(absoluteNumberPastSeason(videos, 2, 2), null, "season 2 has an episode 5");
  assert.equal(absoluteNumberPastSeason(videos, 2, 3), 6);
  assert.equal(absoluteNumberPastSeason(videos, 1, 3), null);
  assert.equal(absoluteNumberPastSeason(videos, 0, 90), null);
  assert.equal(absoluteNumberPastSeason(undefined, 2, 3), null);
  assert.equal(absoluteNumberPastSeason([...videos, { season: 2, episode: 6 }], 2, 3), null);
  const first = [1, 2, 3].map((episode) => ({ season: 1, episode }));
  const gaps = [...first, { season: 2, number: 1 }, { season: 2, number: 5 }];
  assert.equal(absoluteNumberPastSeason(gaps, 2, 2), null, "the list may leave episodes out");
  const unnumbered = [...first, ...Array.from({ length: 5 }, () => ({ season: 2 }))];
  assert.equal(absoluteNumberPastSeason(unnumbered, 2, 2), null, "or give them no number");
});
