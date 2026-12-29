import { foldArabic, hasArabic, stripDiacritics } from "./music/search-normalize";

/** Small raised letters as in "BBC ONE ᴴᴰ", trade marks, and the invisible signs of emoji. */
const DECORATION = /[\u1d2c-\u1d6a\u2120\u2122]|\ufe0e|\ufe0f|\u200d|\u20e3/g;

// Compare titles without punctuation: "Bleach: Thousand-Year Blood War" and
// "Bleach Thousand Year Blood War" are the same result. Accents and Arabic vowel marks are often
// left out when typing. Other marks stay, since in Hindi, Thai or Japanese they make another letter.
export function titleKey(value: string): string {
  // Most titles are plain, and a TV compares all of them again with every answer.
  if (/^[ -~]*$/.test(value))
    return (
      value
        .toLowerCase()
        .replace(/['`]/g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim() || value.trim()
    );
  const plain = value.replace(DECORATION, "").normalize("NFKC").toLowerCase();
  const letters = stripDiacritics(hasArabic(plain) ? foldArabic(plain) : plain)
    .replace(/['’‘`]/g, "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
  return letters || value.trim();
}

/** The same without the gaps, for telling whether two names are one. Of the Latin letters alone nothing is
 *  left of a Russian or a Japanese name, and then all of them are one. */
export const nameKey = (name: string): string => titleKey(name).replaceAll(" ", "");
