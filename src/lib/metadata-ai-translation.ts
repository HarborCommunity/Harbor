import { aiIsGroq, aiKey, DEFAULT_AI_MODEL, migrateModelId } from "@/lib/ai-models";
import { HARBOR_API_BASE } from "@/lib/config/endpoints";
import { isTextInLanguage } from "@/lib/episode-text-language";
import { LANGUAGES } from "@/lib/i18n/languages";
import { loadEffective, readActiveSource } from "@/lib/settings/profile-store";
import { effectiveTmdbLanguage } from "@/lib/providers/tmdb/tmdb-client";
import {
  pickTmdbTitle,
  shouldUseEnglishTitle,
} from "@/lib/providers/tmdb/tmdb-title-fallback";

// TMDB leaves text in English when it has no translation for the selected metadata
// language. Those English titles and overviews go through the AI model when an AI key
// (OpenRouter or Groq) is set. With no AI key, a free public translator is used so the
// text still reaches the selected language. Results are cached in localStorage so a
// title is translated only once.

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const CACHE_KEY = "harbor.ai-meta-translations.v1";
const CACHE_LIMIT = 600;
const BATCH = 8;

type Ai = { key: string; model: string; groq: boolean };
type Config = {
  /** Null when no AI key is set: the free translator does the work then. */
  ai: Ai | null;
  language: string;
  base: string;
  languageName: string;
  translateTitles: boolean;
  translateDescriptions: boolean;
};

const languageNameOf = (base: string): string =>
  LANGUAGES.find((entry) => entry.code === base)?.label ?? base;

function aiConfig(): Config | null {
  let settings;
  try {
    const { profileId, linked } = readActiveSource();
    settings = loadEffective(profileId, linked);
  } catch {
    return null;
  }
  const language = effectiveTmdbLanguage() || settings.tmdbLanguage || "en";
  const base = language.trim().toLowerCase().split("-")[0] ?? "en";
  if (!base || base === "en") return null;
  const key = aiKey(settings).trim();
  return {
    ai: key
      ? {
          key,
          model: migrateModelId(settings.aiSearchModel?.trim() || "") || DEFAULT_AI_MODEL,
          groq: aiIsGroq(settings),
        }
      : null,
    language,
    base,
    languageName: languageNameOf(base),
    translateTitles: settings.translateTitles !== false,
    translateDescriptions: settings.translateDescriptions !== false,
  };
}

// A tiny LRU persisted in localStorage. Older entries fall off first.
let cache: Map<string, string> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function loadCache(): Map<string, string> {
  if (cache) return cache;
  cache = new Map();
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "string") cache.set(key, value);
      }
    }
  } catch {
    /* a broken cache only means a new translation request */
  }
  return cache;
}

function saveCache(): void {
  if (saveTimer != null) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!cache) return;
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(cache)));
    } catch {
      /* quota full: keep the in-memory cache only */
    }
  }, 600);
}

function remember(key: string, value: string): void {
  const map = loadCache();
  map.delete(key);
  map.set(key, value);
  while (map.size > CACHE_LIMIT) {
    const oldest = map.keys().next().value;
    if (oldest == null) break;
    map.delete(oldest);
  }
  saveCache();
}

async function askAi(
  ai: Ai,
  system: string,
  texts: string[],
): Promise<(string | null)[]> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${ai.key}`,
    "Content-Type": "application/json",
  };
  if (!ai.groq) {
    headers["HTTP-Referer"] = HARBOR_API_BASE;
    headers["X-Title"] = "Harbor";
  }
  const res = await fetch(ai.groq ? GROQ_URL : OPENROUTER_URL, {
    method: "POST",
    headers,
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      model: ai.model,
      temperature: 0.2,
      max_tokens: 4000,
      messages: [
        { role: "system", content: system },
        {
          role: "user",
          content: texts.map((text, i) => `<r${i + 1}>${text}</r${i + 1}>`).join("\n"),
        },
      ],
    }),
  }).catch(() => null);
  if (!res?.ok) return texts.map(() => null);
  const data = (await res.json().catch(() => null)) as {
    choices?: Array<{ message?: { content?: string } }>;
  } | null;
  const content = data?.choices?.[0]?.message?.content ?? "";
  return texts.map((_, i) => {
    const match = content.match(new RegExp(`<r${i + 1}>([\\s\\S]*?)</r${i + 1}>`));
    return match?.[1]?.trim() || null;
  });
}

const GOOGLE_URL = "https://clients5.google.com/translate_a/t";
const GOOGLE_CHUNK = 1200;

function splitForGoogle(text: string): string[] {
  if (text.length <= GOOGLE_CHUNK) return [text];
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > GOOGLE_CHUNK) {
    const window = rest.slice(0, GOOGLE_CHUNK);
    const sentence = Math.max(window.lastIndexOf(". "), window.lastIndexOf("! "), window.lastIndexOf("? "), window.lastIndexOf("\n"));
    const space = window.lastIndexOf(" ");
    const cut = sentence > GOOGLE_CHUNK / 2 ? sentence + 1 : space > 0 ? space : GOOGLE_CHUNK;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Free translator used when no AI key is configured. Returns null on any failure. */
async function googleTranslate(text: string, target: string): Promise<string | null> {
  const pieces = splitForGoogle(text);
  let joined = "";
  for (const piece of pieces) {
    const params = new URLSearchParams({
      client: "dict-chrome-ex",
      sl: "en",
      tl: target,
      q: piece,
    });
    const res = await fetch(`${GOOGLE_URL}?${params}`, {
      signal: AbortSignal.timeout(12000),
    }).catch(() => null);
    if (!res?.ok) return null;
    const data = (await res.json().catch(() => null)) as unknown;
    const first = Array.isArray(data) ? data[0] : null;
    let translated: string | null = null;
    if (typeof first === "string") translated = first;
    else if (Array.isArray(first) && typeof first[0] === "string") translated = first[0];
    else if (Array.isArray(first) && Array.isArray(first[0])) {
      translated = first
        .map((segment) => (Array.isArray(segment) ? String(segment[0] ?? "") : ""))
        .join("");
    }
    if (!translated?.trim()) return null;
    joined += (joined ? " " : "") + translated.trim();
  }
  return joined.trim() || null;
}

async function translateWithGoogle(
  texts: string[],
  target: string,
): Promise<string[]> {
  const out = new Array<string>(texts.length).fill("");
  let next = 0;
  const worker = async () => {
    while (next < texts.length) {
      const index = next++;
      out[index] = (await googleTranslate(texts[index]!, target)) ?? "";
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, texts.length) }, worker));
  return out;
}

async function translateTexts(
  entries: Array<{ text: string | undefined; need: boolean }>,
  kind: "title" | "overview",
  config: Config,
): Promise<Array<string | undefined>> {
  const out = entries.map((entry) => entry.text);
  const indexes: number[] = [];
  entries.forEach((entry, i) => {
    if (entry.need && entry.text?.trim()) indexes.push(i);
  });
  const missing: number[] = [];
  for (const i of indexes) {
    const text = entries[i]!.text!.trim();
    const cacheKey = `${kind}|${config.base}|${text}`;
    const hit = loadCache().get(cacheKey);
    if (hit != null) out[i] = hit;
    else missing.push(i);
  }
  const system =
    kind === "title"
      ? `You translate movie and TV show titles into ${config.languageName}. Translate the meaning of each title naturally. Keep names, numbers and punctuation. If a title is already in ${config.languageName}, return it unchanged. Each title is wrapped in <rN>…</rN>; answer with every title translated inside the same tags and nothing else.`
      : `You translate movie and TV show plot descriptions into ${config.languageName}. Write natural, fluent ${config.languageName}, keeping names, numbers and tone. If a text is already in ${config.languageName}, return it unchanged. Each description is wrapped in <rN>…</rN>; answer with every description translated inside the same tags and nothing else.`;
  const save = (index: number | undefined, text: string | null | undefined) => {
    if (index == null || !text?.trim()) return;
    const value = text.trim();
    out[index] = value;
    remember(`${kind}|${config.base}|${entries[index]!.text!.trim()}`, value);
  };
  const missingTexts = missing.map((i) => entries[i]!.text!.trim());
  if (config.ai) {
    for (let start = 0; start < missing.length; start += BATCH) {
      const chunk = missing.slice(start, start + BATCH);
      const translated = await askAi(
        config.ai,
        system,
        chunk.map((i) => entries[i]!.text!.trim()),
      ).catch(() => []);
      translated.forEach((text, j) => save(chunk[j], text));
    }
  } else {
    const target = config.base === "zh" ? "zh-CN" : config.base;
    const translated = await translateWithGoogle(missingTexts, target).catch(() =>
      missingTexts.map(() => ""),
    );
    translated.forEach((text, j) => save(missing[j], text));
  }
  return out;
}

/** True when a text would show in English or another language instead of the target. */
function needsTranslation(text: string | undefined, base: string, englishFallback = false): boolean {
  const value = text?.trim();
  if (!value) return false;
  if (!base || base === "en") return false;
  return englishFallback || !isTextInLanguage(value, base);
}

/**
 * Translates titles that TMDB could not localize. `englishFallback` says the title
 * currently comes from TMDB's English block (or the original when no block exists).
 */
export async function aiTranslateTitles(
  entries: Array<{ text: string | undefined; englishFallback?: boolean }>,
  language?: string,
): Promise<Array<string | undefined>> {
  const config = aiConfig();
  if (!config || !config.translateTitles) return entries.map((entry) => entry.text);
  const target = language?.trim().toLowerCase().split("-")[0] || config.base;
  if (target !== config.base) return entries.map((entry) => entry.text);
  return translateTexts(
    entries.map((entry) => ({
      text: entry.text,
      need: needsTranslation(entry.text, target, entry.englishFallback === true),
    })),
    "title",
    config,
  );
}

/** Translates one title when it is still in English. Returns the input on failure. */
export async function aiTranslateTitle(
  text: string | undefined,
  opts?: { language?: string; englishFallback?: boolean },
): Promise<string | undefined> {
  const [translated] = await aiTranslateTitles(
    [{ text, englishFallback: opts?.englishFallback }],
    opts?.language,
  );
  return translated;
}

/** Translates overviews that TMDB left in English. */
export async function aiTranslateOverviews(
  entries: Array<{ text: string | undefined; englishFallback?: boolean }>,
  language?: string,
): Promise<Array<string | undefined>> {
  const config = aiConfig();
  if (!config || !config.translateDescriptions) return entries.map((entry) => entry.text);
  const target = language?.trim().toLowerCase().split("-")[0] || config.base;
  if (target !== config.base) return entries.map((entry) => entry.text);
  return translateTexts(
    entries.map((entry) => ({
      text: entry.text,
      need: needsTranslation(entry.text, target, entry.englishFallback === true),
    })),
    "overview",
    config,
  );
}

export async function aiTranslateOverview(
  text: string | undefined,
  opts?: { language?: string; englishFallback?: boolean },
): Promise<string | undefined> {
  const [translated] = await aiTranslateOverviews(
    [{ text, englishFallback: opts?.englishFallback }],
    opts?.language,
  );
  return translated;
}

/** The TMDB title pick, then AI translation when the picked title fell back to English. */
export async function aiPickTmdbTitle(args: {
  localized: string;
  original: string;
  english?: string | null;
  originalLanguage?: string | null;
  targetLanguage?: string | null;
  translateTitles: boolean;
}): Promise<string> {
  const picked = pickTmdbTitle(args);
  const englishFallback =
    !!args.english?.trim() &&
    args.translateTitles &&
    shouldUseEnglishTitle(args);
  const translated = await aiTranslateTitle(picked, {
    language: args.targetLanguage ?? undefined,
    englishFallback,
  });
  return translated?.trim() || picked;
}
