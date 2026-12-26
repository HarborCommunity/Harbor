import assert from "node:assert/strict";
import test from "node:test";
import {
  playbackAudioChoice,
  selectPlaybackAudio,
  selectRememberedAudio,
  type PlaybackAudioChoice,
} from "../src/lib/player/audio-choice";
import type { TrackInfo } from "../src/lib/player/bridge";

const track = (id: string, title: string): TrackInfo => ({
  id,
  title,
  label: title,
  lang: "eng",
  codec: "aac",
  channels: "stereo",
  kind: "audio",
  selected: true,
});
test("restores distinguishable same-language audio by semantic track details after id changes", () => {
  const choice = playbackAudioChoice(track("1", "Original mix"));
  const tracks = [track("8", "Commentary"), track("9", "Original mix")];
  assert.equal(selectPlaybackAudio(tracks, choice)?.id, "9");
});
test("ambiguous indistinguishable tracks are not guessed after their ids change", () => {
  const choice = playbackAudioChoice(track("1", "English"));
  assert.equal(selectPlaybackAudio([track("8", "English"), track("9", "English")], choice), null);
  assert.equal(
    selectPlaybackAudio([track("1", "English"), track("9", "English")], choice)?.id,
    "1",
  );
});

test("untagged dubs restore by unique distinctive title despite incomplete decoder metadata", () => {
  const english = { ...track("2", "English Dub"), lang: undefined };
  const choice = playbackAudioChoice({ ...english, codec: "DTS", channelCount: 6 });
  const french = { ...english, id: "1", title: "French (International) : Dolby Digital 5.1" };
  const reopened = { ...english, id: "3", lang: "und", codec: undefined };
  assert.equal(selectPlaybackAudio([french, reopened], choice), reopened);
  assert.equal(selectPlaybackAudio([french], choice), null);
  assert.equal(selectPlaybackAudio([reopened, { ...reopened, id: "4" }], choice), null);
});

test("untagged exact session matching requires a unique distinctive title", () => {
  const commentary = {
    id: "1",
    title: "Commentary",
    label: "Commentary",
    lang: "und",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    kind: "audio" as const,
    selected: true,
  };
  const choice = playbackAudioChoice(commentary);
  const ac3 = { ...commentary, id: "2", codec: "AC3", channels: "5.1", channelCount: 6 };
  assert.equal(selectPlaybackAudio([ac3, commentary], choice), null);
  assert.equal(selectPlaybackAudio([{ ...commentary, id: "1" }], choice)?.id, "1");
  assert.equal(selectPlaybackAudio([{ ...commentary, id: "4" }], choice)?.id, "4");
  const generic = { ...commentary, id: "3", title: "English", label: "English" };
  assert.equal(selectPlaybackAudio([generic], playbackAudioChoice(generic)), null);

  const englishDub = { ...commentary, id: "5", title: "English Dub", label: "English Dub" };
  const frenchDub = { ...commentary, id: "6", title: "French Dub", label: "French Dub" };
  assert.equal(selectPlaybackAudio([englishDub], playbackAudioChoice(englishDub))?.id, "5");
  assert.equal(selectPlaybackAudio([frenchDub], playbackAudioChoice(englishDub)), null);
});

test("mpv codec description enrichment does not change the identity of the same audio codec", () => {
  const choice = playbackAudioChoice({
    ...track("2", "Commentary"),
    codec: "AAC (ADVANCED AUDIO CODING)",
  });
  assert.equal(
    selectPlaybackAudio([{ ...track("2", "Commentary"), codec: "aac" }], choice)?.id,
    "2",
  );
});

test("mpv unknown2 layout before decoder activation matches the saved stereo track with the same count", () => {
  const selected = { ...track("2", "Commentary"), lang: "ara", channelCount: 2 };
  const inactive = { ...selected, selected: false, channels: "unknown2" };
  assert.equal(selectPlaybackAudio([inactive], playbackAudioChoice(selected))?.id, "2");
  assert.equal(selectPlaybackAudio([selected], playbackAudioChoice(inactive))?.id, "2");
});

test("remembered per-show audio matches the same language and label with new ids and formats", () => {
  const saved = {
    id: "1",
    lang: "rus",
    title: "Dub Studio A",
    codec: "AC3",
    channels: "5.1",
    channelCount: 6,
  };
  const nextFile = [
    { ...track("7", "Dub Studio B"), lang: "rus", codec: "AAC", channelCount: 2 },
    {
      ...track("8", "Dub Studio A"),
      lang: "rus",
      codec: "AAC (ADVANCED AUDIO CODING)",
      channels: "stereo",
      channelCount: 2,
    },
  ];
  assert.equal(selectRememberedAudio(nextFile, saved)?.id, "8");
});

test("a stale id from another file never selects a different dub", () => {
  const saved = {
    id: "1",
    lang: "eng",
    title: "Commentary",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  };
  const nextFile = [
    { ...track("1", "Original"), codec: "aac", channelCount: 2 },
    { ...track("2", "Commentary"), codec: "aac", channelCount: 2 },
  ];
  assert.equal(selectRememberedAudio(nextFile, saved)?.id, "2");
});

test("different languages and regional Portuguese variants are never matched", () => {
  const saved = {
    id: "1",
    lang: "pt-BR",
    title: "Portuguese",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  };
  const european = [{ ...track("2", "Portuguese"), lang: "pt", codec: "aac", channelCount: 2 }];
  assert.equal(selectRememberedAudio(european, saved), null);
  const latin = [{ ...track("3", "Spanish"), lang: "es", codec: "aac", channelCount: 2 }];
  assert.equal(selectRememberedAudio(latin, { ...saved, lang: "es-419", title: "Spanish" }), null);
});

test("duplicate same-language labels are resolved by audio format", () => {
  const saved = {
    id: "1",
    lang: "eng",
    title: "English 5.1",
    codec: "AC3",
    channels: "5.1",
    channelCount: 6,
  };
  const nextFile = [
    { ...track("4", "English 5.1"), codec: "AAC", channels: "stereo", channelCount: 2 },
    { ...track("5", "English 5.1"), codec: "AC3", channels: "5.1", channelCount: 6 },
  ];
  assert.equal(selectRememberedAudio(nextFile, saved)?.id, "5");
  const ambiguous = nextFile.map((t) => ({ ...t, codec: "AC3", channels: "5.1", channelCount: 6 }));
  assert.equal(selectRememberedAudio(ambiguous, saved), null);
});

test("an absent informative label is not replaced with a same-format commentary track", () => {
  const saved = {
    id: "1",
    lang: "rus",
    title: "Dub Studio A",
    codec: "AC3",
    channels: "5.1",
    channelCount: 6,
  };
  const nextFile = [
    {
      ...track("1", "Dub Studio B"),
      lang: "rus",
      codec: "AAC",
      channels: "stereo",
      channelCount: 2,
    },
    {
      ...track("2", "Director Commentary"),
      lang: "rus",
      codec: "AC3",
      channels: "5.1",
      channelCount: 6,
    },
  ];
  assert.equal(selectRememberedAudio(nextFile, saved), null);
});

test("a label that only repeats the language allows a unique format match that respects allow()", () => {
  const saved = {
    id: "1",
    lang: "eng",
    title: "English",
    codec: "AC3",
    channels: "5.1",
    channelCount: 6,
  };
  const nextFile = [
    { ...track("1", "English 5.1"), codec: "AAC", channels: "stereo", channelCount: 2 },
    { ...track("2", "English Surround"), codec: "AC3", channels: "5.1", channelCount: 6 },
    { ...track("3", "Track 2"), codec: "AC3", channels: "5.1", channelCount: 6 },
  ];
  const allow = (list: TrackInfo[]) =>
    list.filter((t) => !/commentary|track 2/i.test(t.title ?? t.label));
  assert.equal(selectRememberedAudio(nextFile, saved, allow)?.id, "2");
  const onlyBlockedAndOther = [
    nextFile[0],
    { ...nextFile[1], id: "4", title: "Director Commentary", label: "Director Commentary" },
  ];
  assert.equal(selectRememberedAudio(onlyBlockedAndOther, saved, allow), null);
  assert.equal(
    selectRememberedAudio(
      [nextFile[0], nextFile[1], { ...nextFile[2], id: "5", title: "English 5.1" }],
      saved,
    ),
    null,
  );
});

test("format fallback requires the saved codec and channel count to be confirmed", () => {
  const saved = {
    id: "1",
    lang: "eng",
    title: "English",
    codec: "AAC",
    channels: "stereo",
    channelCount: 2,
  };
  const codecOnly = [
    {
      ...track("7", "English"),
      lang: "eng",
      codec: "AAC",
      channels: undefined,
      channelCount: undefined,
    },
  ];
  assert.equal(selectRememberedAudio(codecOnly, saved), null);
  const countOnly = [
    {
      ...track("8", "English"),
      lang: "eng",
      codec: undefined,
      channels: "stereo",
      channelCount: 2,
    },
  ];
  assert.equal(selectRememberedAudio(countOnly, saved), null);
  const otherCodec = [
    { ...track("9", "English"), lang: "eng", codec: "AC3", channels: "stereo", channelCount: 2 },
  ];
  assert.equal(selectRememberedAudio(otherCodec, saved), null);
  const unknownLayout = [
    { ...track("9", "English"), lang: "eng", codec: "AAC", channels: "unknown2", channelCount: 2 },
  ];
  assert.equal(selectRememberedAudio(unknownLayout, saved)?.id, "9");
  const processorLayout = [
    {
      ...track("11", "English"),
      lang: "eng",
      codec: "AAC",
      channels: undefined,
      channelCount: 2,
    },
  ];
  assert.equal(selectRememberedAudio(processorLayout, saved)?.id, "11");
  const exact = [
    {
      ...track("10", "English"),
      lang: "eng",
      codec: "AAC (ADVANCED AUDIO CODING)",
      channels: "stereo",
      channelCount: 2,
    },
  ];
  assert.equal(selectRememberedAudio(exact, saved)?.id, "10");
});

test("an identical generic label does not override the format match", () => {
  const saved = {
    id: "1",
    lang: "eng",
    title: "English",
    codec: "AC3",
    channels: "5.1",
    channelCount: 6,
  };
  const nextFile = [
    { ...track("1", "English"), codec: "AAC", channels: "stereo", channelCount: 2 },
    { ...track("2", "English Surround"), codec: "AC3", channels: "5.1", channelCount: 6 },
  ];
  assert.equal(selectRememberedAudio(nextFile, saved)?.id, "2");
});

test("untagged tracks match only a unique explicit title, and malformed prefs are ignored", () => {
  const untagged = [
    {
      ...track("1", "Dub A"),
      lang: undefined,
      codec: undefined,
      channels: undefined,
      channelCount: undefined,
    },
    {
      ...track("2", "Dub B"),
      lang: "und",
      codec: undefined,
      channels: undefined,
      channelCount: undefined,
    },
  ];
  const saved = { id: "1", lang: "und", title: "Dub A" };
  assert.equal(selectRememberedAudio(untagged, saved)?.id, "1");
  assert.equal(selectRememberedAudio(untagged, { ...saved, title: "Dub C" }), null);
  assert.equal(selectRememberedAudio(untagged, { id: "" }), null);
  assert.equal(selectRememberedAudio(untagged, null), null);
  for (const malformed of [
    { id: "1", lang: "eng", title: 42 },
    { id: "1", lang: "eng", title: "English", codec: 7 },
    { id: "1", lang: "eng", title: "English", channels: ["stereo"] },
    { id: "1", lang: "eng", title: "English", channelCount: "2" },
  ]) {
    assert.doesNotThrow(() =>
      selectRememberedAudio(untagged, malformed as unknown as PlaybackAudioChoice),
    );
    assert.equal(
      selectRememberedAudio(untagged, malformed as unknown as PlaybackAudioChoice),
      null,
    );
  }
});

test("an unresolved layout cannot conceal a different or unverified channel count", () => {
  const selected = { ...track("2", "Commentary"), lang: "ara", channelCount: 2 };
  for (const other of [
    { channels: "unknown6", channelCount: 6 },
    { channels: "unknown2", channelCount: 6 },
    { channels: "unknown2", channelCount: undefined },
    { channels: "5.1", channelCount: 6 },
    { channels: "downmix", channelCount: 2 },
  ]) {
    assert.equal(
      selectPlaybackAudio([{ ...selected, ...other }], playbackAudioChoice(selected)),
      null,
    );
  }
});
