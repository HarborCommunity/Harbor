import type { DubSub, Stream } from "../types";
import { FLAG_RX, FLAG_TO_LANGUAGE, LANG_TOKENS } from "./parser-language";

// The language words of release names, longest first. VOSTFR says French subtitles, not sound.
const WORD = Object.keys(LANG_TOKENS)
  .filter((word) => word !== "VOSTFR")
  .sort((a, b) => b.length - a.length)
  .join("|");
// Two letters name a language only where a release plainly uses them so: "[JA]", "JP-Dub", "PLSUB".
const CODES: Record<string, string> = {
  EN: "English",
  JA: "Japanese",
  JP: "Japanese",
  ES: "Spanish",
  FR: "French",
  DE: "German",
  IT: "Italian",
  PT: "Portuguese",
  RU: "Russian",
  KO: "Korean",
  ZH: "Chinese",
  PL: "Polish",
  NL: "Dutch",
  TR: "Turkish",
  HI: "Hindi",
  AR: "Arabic",
};
const ITEM = String.raw`(?:${WORD}|${Object.keys(CODES).join("|")})(?:-[a-z]{2})?`;
// Words that name a dubbed sound are never a language of subtitles: "[Multi-Sub][Dublado]".
const SUB_ITEM = String.raw`(?!(?:DUBLADO|VFF|VFQ)(?![a-z]))${ITEM}`;
const SUB = String.raw`sub(?:s|bed|titles?|titled|french)?`;
const OTHER_SUB_WORDS = String.raw`subtitulad[oa]s?|subt[ií]tulos|legendad[oa]s?|legendas?|napisy|vost(?:fr|a)?`;
// "multi" before "VOSTFR" is the sound: "MULTi.VOSTFR+FRENCH". "Dual Subs" is two of subtitles.
const SUBTITLED = String.raw`(?:(?:multi(?:ple)?[ .-]?|dual[ .-]?|soft|hard|fan|[em])?${SUB}|${OTHER_SUB_WORDS})(?![a-z])`;
// "ESub" and "MSubs" name their own languages, English and many: "Hindi ESub" speaks Hindi.
const SUBTITLED_AFTER_LANGUAGE = String.raw`(?:(?:soft|hard|fan)?${SUB}|${OTHER_SUB_WORDS})(?![a-z])`;
// "Subs", "Multi-Subs", "ESub", "KORSUB", "PLSUB", "Legendado", "Napisy". Not "Subaru".
const SUB_WORD_RX = new RegExp(
  String.raw`(?:(?<![a-z])|(?<=${ITEM}))(?:${SUBTITLED})(?![a-z])`,
  "i",
);
// A fansub group: "[SubsPlease]", "[PuyaSubs!]".
const SUB_GROUP_RX = /^\[[^\]]*sub[^\]]*\]/im;
const NO_SUBS_RX = /\bno[ .-]?subs?\b|\[raw\]/gi;
// "RUS(ext)": a sound in a file of its own beside the video, which the video does not play.
const EXTERNAL_RX = new RegExp(String.raw`(?<![a-z])${ITEM}\s*\(ext\)`, "gi");
const listOf = (item: string) => String.raw`${item}(?:[\s,.+&/|()[\]-]{1,4}${item}(?![a-z]))*`;
const LIST = listOf(ITEM);
// "Sub (Rus Eng)", "Multiple Subtitle] [ENG][POR-BR]", "multisubs:eng fre": the languages after it.
const SUBS_AFTER_RX = new RegExp(
  String.raw`(?:${SUBTITLED})[\s:.()[\]-]*${listOf(SUB_ITEM)}(?![a-z])`,
  "gi",
);
// "Eng Sub", "English Subtitles", "PT-BR Legendado": the language before it, unless a list follows,
// as in "Ita.Jap.Sub.Ita.Eng".
const SUBS_BEFORE_RX = new RegExp(
  String.raw`(?<![a-z])${SUB_ITEM}[ .-]?(?:${SUBTITLED_AFTER_LANGUAGE})(?![a-z])(?![\s:.()[\]-]*${ITEM}(?![a-z]))`,
  "gi",
);
// "EngDub", "English Dub", "JP-Dub": a dub in that language. A Japanese one is an anime's own sound.
const DUBBED_IN_RX = new RegExp(String.raw`(?<![a-z])(${ITEM})[ .-]?dub(?:bed|s)?(?![a-z])`, "gi");
const DUB_RX = /\b(?:dub(?:bed|bing|s|lado)?|doblado|lektor|[mda]vo)\b/i;
// The sound of Russian trackers: "| D P A", "| D |" (dub, voice-overs).
const TRACKER_DUB_RX = /\|\s*[DPAL]\d?(?:\s+[DPAL]\d?)*\s*(?=\||$)/m;
const DUAL_RX = /\bdual(?:[ .-]?(?:audio|dub))?\b(?![ .-]?subs?\b)/i;
const MULTI_RX = /\bmulti(?:[ .-]?(?:audio|dub|lang(?:uage)?s?))?\b(?![ .-]?sub)/i;
// Codes that are also words or names count only in capitals: "Chainsaw Man", "Dan Da Dan".
const ALSO_WORDS = new Set([
  "MAN",
  "DAN",
  "FIN",
  "ROM",
  "RON",
  "HUN",
  "TAM",
  "NOR",
  "VIE",
  "CHI",
  "THA",
  "TEL",
  "ARA",
  "CES",
]);
const NAMED_RX = new RegExp(String.raw`(?<![a-z])(${WORD})(?![a-z])`, "gi");
const ONLY_LANGUAGES_RX = new RegExp(String.raw`^\s*${LIST}\s*$`, "i");
const ITEM_RX = new RegExp(String.raw`(?<![a-z])${ITEM}(?![a-z])`, "gi");
// One group, with one more inside it at most: "[RUS(ext) JAP+Sub]".
const BRACKET_RX = /[[(]((?:[^[\]()]|\([^()]*\))*)[\])]/g;
// Where a release name's own words end: the episode, the season, the year or the resolution.
const ANCHOR_RX =
  /\bS\d{1,2}(?:[ .-]?E\d{1,4})?\b|\b\d{1,2}x\d{2,3}\b|\bE\d{2,4}\b|\b(?:seasons?|saison|temporadas?|stagione|staffel|episodes?|ep|cap)\b|\s-\s\d{1,4}\b|\b(?:19|20)\d{2}\b|\b\d{3,4}p\b|\b4k\b/i;
// Torrentio's line of its own: "Dubbed / Multi Subs / 🇬🇧 / 🇮🇹".
const ADDON_LINE_RX = /^(?:(?:Dubbed|Multi Audio|Dual Audio|Multi Subs|\p{RI}{2})(?: \/ |$))+$/u;
const LABELLED_RX = /^\p{Extended_Pictographic}/u;
const LEADING_GROUP_RX = /^\s*[[(][^\])]*[\])]/;
const VIDEO_FILE_RX = /\.(?:mkv|mp4|m4v|avi|webm|mov|ts|m2ts|wmv|mpg)$/i;

function languageOf(item: string): string | undefined {
  const upper = item.toUpperCase().replace(/-[A-Z]{2}$/, "");
  return LANG_TOKENS[upper] ?? CODES[upper];
}

function flagLanguages(text: string): string[] {
  const out = new Set<string>();
  for (const flag of text.match(FLAG_RX) ?? []) {
    const code = [...flag]
      .map((letter) => String.fromCharCode(letter.codePointAt(0)! - 0x1f1e6 + 65))
      .join("");
    const language = FLAG_TO_LANGUAGE[code];
    if (language) out.add(language);
  }
  return [...out];
}

/** What of a name speaks of sound: not a show's name, which can hold "Man" or "Dan". */
function readableName(name: string): string {
  // "[S01 E05] Chainsaw Man Season 1": a leading group is no end of the name.
  const lead = LEADING_GROUP_RX.exec(name)?.[0].length ?? 0;
  const anchor = ANCHOR_RX.exec(name.slice(lead));
  const end = anchor ? lead + anchor.index : name.length;
  // The groups before the end of the name; those after it come with the rest, read in place.
  const brackets = [...name.matchAll(BRACKET_RX)].filter((m) => m.index < end).map((m) => m[0]);
  return [...brackets, name.slice(end)].join(" ");
}

function readable(line: string): string {
  if (LABELLED_RX.test(line)) return line;
  // A file's path holds several names: "My.Show.S01.FRENCH-Grp/My Show - S01E01.mkv".
  if (VIDEO_FILE_RX.test(line)) return line.split("/").map(readableName).join(" ");
  return readableName(line);
}

/**
 * What a source says of its sound, for showing. Only the release's own words count: a flag is
 * no proof, since an add-on draws the same flags for subtitles, so flags are added only to a
 * source that speaks of dubbed or several sounds and of no subtitles.
 */
export function parseSound(stream: Stream): { dubSub: DubSub | null; soundLanguages: string[] } {
  const lines = [
    stream.title,
    stream.description,
    stream.name,
    stream.behaviorHints?.filename ?? stream.behaviorHints?.fileName,
  ]
    .filter(Boolean)
    .join("\n")
    .replace(/_/g, " ")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  // Torrentio's own line ("Dubbed / Multi Subs / 🇬🇧") repeats the name's words. It holds no
  // episode or year, so only its word for subtitles is read, as any other; its flags are below.
  const addonLines = lines.filter((line) => ADDON_LINE_RX.test(line));
  const blank = (found: string) => " ".repeat(found.length);

  // A word for subtitles is no show's name, so it is looked for in the whole of the names.
  const subbed =
    SUB_WORD_RX.test(lines.join("\n").replace(NO_SUBS_RX, blank)) ||
    lines.some((line) => SUB_GROUP_RX.test(line));
  let text = lines
    .map(readable)
    .join("\n")
    .replace(NO_SUBS_RX, blank)
    .replace(EXTERNAL_RX, blank)
    .replace(SUBS_AFTER_RX, blank)
    .replace(SUBS_BEFORE_RX, blank);

  // Each language with where it was found, so that they come in the order the source names them.
  const found: [number, string][] = [];
  const name = (at: number, language: string | undefined) => {
    if (language) found.push([at, language]);
  };
  let dubbedIn = false;
  text = text.replace(DUBBED_IN_RX, (match, item: string, at: number) => {
    const language = languageOf(item);
    name(at, language);
    if (language !== "Japanese") dubbedIn = true;
    return blank(match);
  });
  const dual = DUAL_RX.test(text) || MULTI_RX.test(text);
  const dubbed = dubbedIn || DUB_RX.test(text) || TRACKER_DUB_RX.test(text);

  // A bracket of languages alone. Three or more without Japanese, an anime's own sound, and
  // without a word of sound are a list of subtitles: "[ESP-LAT-ENG]".
  text = text.replace(BRACKET_RX, (match, inner: string, at: number) => {
    if (!ONLY_LANGUAGES_RX.test(inner)) return match;
    const languages = (inner.match(ITEM_RX) ?? []).map(languageOf);
    const subtitles = languages.length > 2 && !languages.includes("Japanese") && !dual && !dubbed;
    if (!subtitles) languages.forEach((language) => name(at, language));
    return blank(match);
  });
  for (const m of text.matchAll(NAMED_RX)) {
    const word = m[1].toUpperCase();
    if (!ALSO_WORDS.has(word) || m[1] === word) name(m.index, LANG_TOKENS[word]);
  }
  const named = [...new Set(found.sort((a, b) => a[0] - b[0]).map(([, language]) => language))];

  let dubSub: DubSub | null = null;
  if (dual || named.length > 1) dubSub = "dual";
  else if (dubbed || named.some((language) => language !== "Japanese")) dubSub = "dub";
  else if (subbed || named.length > 0) dubSub = "sub";

  const soundLanguages = [...named];
  const flags = flagLanguages(addonLines.join("\n"));
  if (!subbed && (dual || dubbed) && flags.length <= (dual ? 2 : 3)) {
    for (const language of flags) {
      // "Spanish" from a flag is already said where "Spanish (Latin America)" is.
      const listed = soundLanguages.some((l) => l === language || l.startsWith(`${language} (`));
      if (!listed) soundLanguages.push(language);
    }
  }
  return { dubSub, soundLanguages };
}
