// Reads the dialogue in a strip and translates it with Claude.
// The image is passed to Claude by its URL on X's own image server. The server also
// reads the pictures to find the panels (panels.ts) and sends Claude numbered copies; no picture is stored.
import Anthropic from "@anthropic-ai/sdk";
import { ORDER_RULE, OUTLINE_RULE, asImages, fillPanels, outlineCheckSchema, outlinePanels, type Box } from "./panels";

// A piece of a Japanese line; "reading" is the hiragana for kanji, or "" when the piece has no kanji.
export type Seg = { text: string; reading: string };
export type Line = { speaker: string; ja: string; en: string; ruby?: Seg[] };
// box: where the panel sits on the art (see panels.ts); missing on strips not outlined.
// On outlined strips a panel with no words is kept, with no lines, so the numbers match the art.
export type Panel = { panel: number; lines: Line[]; box?: Box };
export type Translation = { panels: Panel[]; note: string };

const client = new Anthropic();

const RUBY_RULE = `"ruby" splits the Japanese line into pieces in order, so that joining every piece's "text" gives back the line exactly, character for character. Give each piece that contains kanji its reading in hiragana in "reading", as the word is read in this context (keep any trailing kana in "text" only if it is part of the same piece, and include it in the reading too). Pieces with no kanji get "reading": "".`;

const PROMPT = `You are helping one reader follow a short Japanese web manga strip for personal use.
Read the speech, thought and caption text panel by panel (within a panel, right to left) and translate each line into natural, warm Canadian English that keeps the tone and any wordplay.
Use common romanised character names (for example Chiikawa, Hachiware, Usagi, Momonga, Rakko, Kurimanju, Shisa, Yoroi). The armoured characters (鎧さん, ヨロイさん) are always "Yoroi", as a speaker and in the English lines; never "Armoured Guy", "Armored Guy" or "Armour". If you can't tell who speaks, use "?".
Include sound effects and wordless cries with a short English gloss.
Don't describe the artwork beyond what a reader needs to follow the joke, and don't invent lines.
"note" is one optional sentence on a pun, cultural reference or ambiguous line, or an empty string.
${RUBY_RULE}`;

// With outlines, the numbers come from the art; without, Claude numbers the panels itself.
const NUMBERED = `After the pictures come numbered copies of the same pictures. Read the words from the plain pictures, and use the copies for the panels.
${OUTLINE_RULE}
When the outlines are good, give one entry in "panels" for every numbered panel, using its number, with empty "lines" if it has no words, and each panel's lines in the order they're read. When they're bad, ignore the outlines and their numbers, and number the panels yourself by this rule:
${ORDER_RULE}`;

const segSchema = {
  type: "array",
  items: {
    type: "object",
    properties: { text: { type: "string" }, reading: { type: "string" } },
    required: ["text", "reading"],
    additionalProperties: false,
  },
} as const;

const translationProperties = {
  panels: {
    type: "array",
    items: {
      type: "object",
      properties: {
        panel: { type: "integer" },
        lines: {
          type: "array",
          items: {
            type: "object",
            properties: { speaker: { type: "string" }, ja: { type: "string" }, en: { type: "string" }, ruby: segSchema },
            required: ["speaker", "ja", "en", "ruby"],
            additionalProperties: false,
          },
        },
      },
      required: ["panel", "lines"],
      additionalProperties: false,
    },
  },
  note: { type: "string" },
} as const;
const schema = { type: "object", properties: translationProperties, required: ["panels", "note"], additionalProperties: false } as const;
const numberedSchema = {
  type: "object",
  properties: { ...outlineCheckSchema, ...translationProperties },
  required: ["outlines", "outline_problem", "panels", "note"],
  additionalProperties: false,
} as const;

// Opus for new strips (daily run, Fetch a month); Sonnet for the year script, which reads many strips at once.
export type TranslateModel = "claude-opus-5-5" | "claude-sonnet-5-5";

export async function translateStrip(
  imageUrls: string[],
  postText: string,
  model: TranslateModel = "claude-opus-5-5",
): Promise<Translation | null> {
  // Without outlines, for whatever reason, the strip is still translated.
  const found = await outlinePanels(imageUrls).catch(() => null);
  const outlines = !found || "problem" in found ? null : found;
  const response = await client.beta.messages.create({
    model,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    // A declined Sonnet request retries on the previous Sonnet, so the year script never falls back to Opus.
    fallbacks: model === "claude-sonnet-5-5" ? [{ model: "claude-sonnet-5" }] : "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: outlines ? numberedSchema : schema } },
    messages: [
      {
        role: "user",
        content: [
          ...imageUrls.map((url) => ({ type: "image" as const, source: { type: "url" as const, url } })),
          ...(outlines ? asImages(outlines.pictures) : []),
          { type: "text", text: `${PROMPT}\n${outlines ? NUMBERED : ORDER_RULE}\n\nThe post's own caption, for context:\n${postText}` },
        ],
      },
    ],
  });

  if (response.stop_reason === "refusal") return null;
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let answer: Translation & { outlines?: "good" | "bad" };
  try {
    answer = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed: Translation = { panels: answer.panels, note: answer.note };
  // With outlines Claude agrees with, the panels are the ones found in the art; otherwise they're
  // Claude's own, without boxes.
  if (outlines && answer.outlines === "good") {
    const placed = parsed.panels.flatMap((p) => p.lines.map((line) => ({ line, panel: p.panel })));
    parsed.panels = fillPanels(outlines.boxes, placed) ?? parsed.panels;
  }
  // Keep readings only where they join back to the exact line; the daily run retries the rest.
  for (const line of parsed.panels.flatMap((p) => p.lines)) {
    if (!rubyMatches(line.ja, line.ruby)) delete line.ruby;
  }
  return parsed;
}

export function rubyMatches(ja: string, ruby: Seg[] | undefined): ruby is Seg[] {
  return !!ruby && ruby.map((s) => s.text).join("") === ja;
}

const annotateSchema = {
  type: "object",
  properties: { lines: { type: "array", items: { type: "object", properties: { ruby: segSchema }, required: ["ruby"], additionalProperties: false } } },
  required: ["lines"],
  additionalProperties: false,
} as const;

// Adds hiragana readings to lines already saved (text only, no image), in the same order.
export async function annotateLines(lines: string[]): Promise<(Seg[] | null)[] | null> {
  const response = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: annotateSchema } },
    messages: [
      {
        role: "user",
        content: `These are lines of dialogue from a Japanese web manga strip, one per entry, in order. Return one entry per line, in the same order.\n${RUBY_RULE}\n\n${JSON.stringify(lines)}`,
      },
    ],
  });
  if (response.stop_reason === "refusal") return null;
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  try {
    const out = JSON.parse(text) as { lines: { ruby: Seg[] }[] };
    return lines.map((ja, i) => (rubyMatches(ja, out.lines[i]?.ruby) ? out.lines[i].ruby : null));
  } catch {
    return null;
  }
}
