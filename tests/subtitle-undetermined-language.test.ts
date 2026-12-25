import assert from "node:assert/strict";
import test from "node:test";
import {
  filterTracksByPreferredLanguage,
  langScore,
  languageName,
  languageTier,
} from "../src/lib/subtitles/language";
import { subtitleTrackLanguageLabel } from "../src/lib/subtitles/track-label";

const sub = (id: string, lang: string | undefined) => ({ id, lang });

test("a track tagged as undetermined is kept like an untagged one", () => {
  const tracks = [sub("1", "und"), sub("2", "UND"), sub("3", undefined), sub("4", "ger")];
  assert.deepEqual(
    filterTracksByPreferredLanguage(tracks, ["English"]).map((t) => t.id),
    ["1", "2", "3"],
  );
});

test("the label and the filter agree on what an undetermined tag is", () => {
  for (const lang of ["und", "unknown", "Undetermined", " ", undefined]) {
    const track = sub("1", lang);
    assert.equal(subtitleTrackLanguageLabel(track), "Embedded");
    assert.equal(filterTracksByPreferredLanguage([track], ["English"]).length, 1);
  }
});

test("a tag that is also a built-in property name is only an unknown language", () => {
  for (const tag of ["constructor", "constructor-x", "__proto__"]) {
    assert.equal(languageName(tag), tag.toUpperCase());
    assert.equal(langScore(tag, ["English"]), -1);
  }
});

test("a tag that names no language comes after every language and offer", () => {
  const groups = ["UND", "XX", "Make Hindi", "French", "English"];
  assert.deepEqual(
    groups.sort((a, b) => languageTier(a, ["English"]) - languageTier(b, ["English"])),
    ["English", "Make Hindi", "French", "UND", "XX"],
  );
});
