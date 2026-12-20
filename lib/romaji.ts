// Hiragana and katakana to romaji (Hepburn), for the hover hints over Japanese lines.
// It reads kana only, so it can't tell particles apart: は stays "ha" and へ stays "he".
// Long vowels (ー) repeat the vowel, so ラーメン is "raamen"; a small っ doubles the next
// consonant (and is written ' when nothing follows, as in えっ → e').

const BASE: Record<string, string> = {
  あ: "a", い: "i", う: "u", え: "e", お: "o",
  か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko",
  が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go",
  さ: "sa", し: "shi", す: "su", せ: "se", そ: "so",
  ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
  た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to",
  だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
  な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no",
  は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo",
  ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo",
  や: "ya", ゆ: "yu", よ: "yo",
  ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro",
  わ: "wa", ゐ: "i", ゑ: "e", を: "o", ん: "n", ゔ: "vu",
  ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o", ゃ: "ya", ゅ: "yu", ょ: "yo", ゎ: "wa", ゕ: "ka", ゖ: "ke",
};

// Two-kana sounds: a kana and the small one after it.
const PAIRS: Record<string, string> = {
  しゃ: "sha", しゅ: "shu", しょ: "sho", しぇ: "she",
  じゃ: "ja", じゅ: "ju", じょ: "jo", じぇ: "je",
  ちゃ: "cha", ちゅ: "chu", ちょ: "cho", ちぇ: "che",
  ぢゃ: "ja", ぢゅ: "ju", ぢょ: "jo",
  つぁ: "tsa", つぃ: "tsi", つぇ: "tse", つぉ: "tso",
  てぃ: "ti", でぃ: "di", てゅ: "tyu", でゅ: "dyu", とぅ: "tu", どぅ: "du",
  ふぁ: "fa", ふぃ: "fi", ふぇ: "fe", ふぉ: "fo", ふゅ: "fyu",
  うぃ: "wi", うぇ: "we", うぉ: "wo",
  ゔぁ: "va", ゔぃ: "vi", ゔぇ: "ve", ゔぉ: "vo",
  いぇ: "ye", くぁ: "kwa", ぐぁ: "gwa",
};
// Any kana ending in -i followed by a small ゃゅょ: きゃ → kya, にょ → nyo.
for (const k of "きぎにひびぴみり") {
  const c = BASE[k].slice(0, -1);
  PAIRS[k + "ゃ"] = `${c}ya`;
  PAIRS[k + "ゅ"] = `${c}yu`;
  PAIRS[k + "ょ"] = `${c}yo`;
}

const KANA = /[ぁ-ゖゝゞァ-ヺー-ヾ]/;
export const KANA_RUN = /[ぁ-ゖゝゞァ-ヺー-ヾ]+/g;
export const isKana = (ch: string) => KANA.test(ch);

// Katakana to hiragana (same sounds, 0x60 apart); ー and anything else stay as they are.
const toHiragana = (s: string) =>
  s.replace(/[ァ-ヶヽヾ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[ヷヸヹヺ]/g, (c) => ({ ヷ: "ゔぁ", ヸ: "ゔぃ", ヹ: "ゔぇ", ヺ: "ゔぉ" })[c]!);

export function toRomaji(kana: string): string {
  const s = toHiragana(kana);
  let out = "";
  let double = false; // a small っ is waiting for the next sound
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "っ") {
      if (double) out += "'"; // っっ: the first one has nothing to double
      double = true;
      continue;
    }
    if (ch === "ー") {
      const vowel = out.match(/[aeiou](?=[^aeiou]*$)/)?.[0];
      if (vowel && /[aeiou]$/.test(out)) out += vowel;
      else out += "-";
      continue;
    }
    if (ch === "ゝ" || ch === "ゞ") {
      // Iteration marks repeat the kana before (ゞ voiced); rare, so a rough take.
      const prev = BASE[s[i - 1]] ?? "";
      out += prev;
      continue;
    }
    let sound = PAIRS[ch + (s[i + 1] ?? "")];
    if (sound) i++;
    else sound = BASE[ch];
    if (!sound) {
      out += ch;
      continue;
    }
    if (ch === "ん" && /^[aeiouy]/.test(BASE[s[i + 1]] ?? PAIRS[(s[i + 1] ?? "") + (s[i + 2] ?? "")] ?? "")) sound = "n'";
    if (double) {
      out += sound.startsWith("ch") ? "t" : /^[aeiou]/.test(sound) ? "'" : sound[0];
      double = false;
    }
    out += sound;
  }
  if (double) out += "'";
  return out;
}
