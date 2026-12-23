// @ts-nocheck -- Node fetch stand-ins are outside the browser tsconfig.
import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { fetchAniListAiringCalendar } from "../src/lib/anilist/airing.ts";
import { anilistAnimeSearch } from "../src/lib/anilist/browse.ts";
import { anilistCharacterSearch } from "../src/lib/anilist/character.ts";
import { anilistFranchise } from "../src/lib/anilist/relations.ts";
import { anilistMediaToMeta } from "../src/lib/anilist/to-meta.ts";
import { ebookDetail } from "../src/lib/ebook/api.ts";
import { decodeEntities } from "../src/lib/html-text.ts";
import { tvmazeEpisodes } from "../src/lib/providers/tvmaze.ts";

const RAW =
  "<br>\n<i>They</i> are called &ldquo;Spider Riders&rdquo;.<br><br>The spy &lt;Twilight&gt; &amp; Ky&#333;ko&#039;s cat &#x2014; &amp;lt;3 &unknown;";
const TEXT = "They are called “Spider Riders”. The spy <Twilight> & Kyōko's cat — &lt;3 &unknown;";

const media = {
  id: 2619,
  idMal: 2619,
  type: "ANIME",
  format: "TV",
  isAdult: false,
  title: { english: "Spider Riders", romaji: "Spider Riders", userPreferred: "Spider Riders" },
  coverImage: { large: null, extraLarge: null },
  description: RAW,
};

globalThis.location ??= new URL("http://localhost/");
/** Answers every request with the description above, in the shape the asked source has. */
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  const query = init?.body ? String(init.body) : "";
  let body = {};
  if (url.includes("tvmaze"))
    body = [{ season: 1, number: 1, airdate: "2026-01-01", summary: RAW }];
  else if (query.includes("airingSchedules"))
    body = {
      data: {
        Page: {
          pageInfo: { hasNextPage: false },
          airingSchedules: [{ airingAt: 1_767_225_600, episode: 1, media }],
        },
      },
    };
  else if (query.includes("characters("))
    body = {
      data: {
        c: { characters: [{ name: { full: "Hunter" }, media: { edges: [{ node: media }] } }] },
      },
    };
  else if (query.includes("relations"))
    body = { data: { Media: { relations: { edges: [{ relationType: "SEQUEL", node: media }] } } } };
  else if (query.includes("staff")) body = { data: { Media: media } };
  else if (query) body = { data: { Page: { media: [media] } } };
  else if (url.includes("mappings")) body = { mappings: { anilist_id: 1, kitsu_id: 7 } };
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
};

const places = {
  "the search": async () => (await anilistAnimeSearch("spider"))[0].overview,
  "a list": async () => anilistMediaToMeta(media).description,
  "the calendar": async () => (await fetchAniListAiringCalendar(2026, 0))[0].overview,
  "a character's titles": async () => (await anilistCharacterSearch("hunter"))[0].anime[0].overview,
  "a franchise": async () => (await anilistFranchise(7))[0].description,
  "an eBook": async () => (await ebookDetail("anilist:2619")).description,
  "TVmaze's episodes": async () => (await tvmazeEpisodes(1))[0].summary,
};

for (const [place, read] of Object.entries(places)) {
  test(`a description in ${place} shows letters, not the codes for them`, async () => {
    // Where a line ends is each place's own choice.
    assert.equal((await read()).replace(/\s+/g, " "), TEXT);
  });
}

test("the description of an eBook keeps its paragraphs", async () => {
  assert.match(await places["an eBook"](), /”\.\nThe spy/);
});

test("every code turns into its letter", () => {
  const letters = {
    "&amp;&lt;&gt;&quot;&apos;": "&<>\"'",
    "a&nbsp;b": "a b",
    "&ldquo;&rdquo;&lsquo;&rsquo;&ndash;&mdash;&hellip;": "“”‘’–—…",
    "&AMP;&#X27;&#x27;&#39;": "&'''",
    "&auml;&Ouml;&eacute;&Egrave;&ntilde;&ccedil;&ocirc;&Aring;": "äÖéÈñçôÅ",
  };
  for (const [codes, text] of Object.entries(letters)) assert.equal(decodeEntities(codes), text);
});

test("a code that names no letter stays as it is", () => {
  for (const code of [
    "&#x110000;",
    "&#xyz;",
    "&unknown;",
    "&constructor;",
    "&quml;",
    "&amp",
    "AT&T; & co",
  ])
    assert.equal(decodeEntities(code), code);
});
