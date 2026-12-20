// Where each panel sits on the art, so the reader can link a panel on the picture to its lines.
// Code finds the panels from the borders in the art (detect.ts), with Claude settling any border it
// can't be sure of (borders.ts), and numbers them in reading order.
// Claude then gets the art with those outlines and numbers drawn on it, says which numbered panel
// each line is in, and whether the outlines are right. If they aren't, the strip has no boxes.
import Anthropic from "@anthropic-ai/sdk";
import { settle, type Answer, type Usage } from "./borders";
import { findPanels, type Doubt, type Grey, type Settled } from "./detect";
import type { Line, Panel } from "./translate";

// image: which of the post's pictures (0 for the first); x, y: top-left corner; w, h: size. All but
// image are fractions (0–1) of the picture's width or height, so a box fits the art at any size.
export type Box = { image: number; x: number; y: number; w: number; h: number };

// How Claude numbers the panels when it has no outlines to go by: the same way readingOrder does, by
// where the panels sit rather than by how the story seems to flow.
export const ORDER_RULE = `Number the panels 1, 2, 3 and so on, always by this rule, including panels with no words:
1. Split the picture into tiers at every border that runs its full width. Take the tiers from top to bottom.
2. Within a tier, take its columns from right to left. Within a column, take its panels from top to bottom before moving to the next column on the left.
3. So in a tier with one tall panel on the left and two panels stacked on the right, the top right panel comes first, the one below it second, and the tall left panel third, even when the tall panel's words seem to come first.
4. In a post with several pictures, number through the first picture, then carry on in the next.
Give each panel's lines in that panel, in the order they're read within it.`;

// What Claude is told about the numbered copies of the art, and asked to check.
export const OUTLINE_RULE = `In the numbered copies, pink outlines mark the panels, each with its number in a pink badge at its top left corner. A program drew them from the black borders in the art, so check them against the art first:
- "outlines" is "bad" if an outline holds two or more panels, if one panel is split between outlines, or if a panel has no outline. Otherwise it's "good". An outline that only sits a little inside or outside its panel's border is good. So is a single outline around a whole picture that has no black panel borders in it, even when it holds several separate drawings.
- "outline_problem" names what's wrong in a few words with the numbers involved, or is an empty string when they're good.
A line belongs to the panel it's drawn in. When its bubble crosses a border, it belongs to the panel of whoever is speaking.`;

export const outlineCheckSchema = {
  outlines: { type: "string", enum: ["good", "bad"] },
  outline_problem: { type: "string" },
} as const;

const MOST = 20; // more panels than this in a post is a misreading of the art

const ROUNDS = 4; // settling one border can bring up another; a strip still in doubt after this is left
const MOST_DOUBTS = 8; // more than this at once is art the code can't read

// What Claude was asked about the borders and answered, for the outline script's debug files.
export type Asked = { image: number; doubt: Doubt } & Answer;
// A post's panels in reading order, and its pictures with them drawn on (JPEG, base64).
export type Outlines = { boxes: Box[]; pictures: string[] };
type Asking = { asked: Asked[]; usage: Usage };

// Finds the panels in a post's pictures. Only a strip with doubtful borders takes Claude requests.
export async function outlinePanels(imageUrls: string[]): Promise<(Outlines | { problem: string }) & Asking> {
  const asking: Asking = { asked: [], usage: { input: 0, output: 0 } };
  try {
    return { ...(await outline(imageUrls, asking)), ...asking };
  } catch (e) {
    // Claude being out of reach says nothing about the art.
    if (e instanceof Anthropic.APIError) throw e;
    return { problem: `couldn't read the art (${e instanceof Error ? e.message : "unknown error"})`, ...asking };
  }
}

async function outline(imageUrls: string[], asking: Asking): Promise<Outlines | { problem: string }> {
  const sharp = (await import("sharp")).default;
  const art = await Promise.all(
    imageUrls.map(async (url) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`it answered ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    }),
  );
  const found: Box[] = [];
  for (const [i, file] of art.entries()) {
    const { data, info } = await sharp(file).flatten({ background: "#fff" }).greyscale().raw().toBuffer({ resolveWithObject: true });
    const inPicture = await settledPanels({ data, width: info.width, height: info.height }, file, i, asking);
    if ("problem" in inPicture) return inPicture;
    found.push(...inPicture.boxes);
  }
  if (found.length > MOST) return { problem: `found ${found.length} panels, too many to be right` };
  const boxes = readingOrder(found).map((i) => found[i]);
  const pictures = await Promise.all(
    art.map(async (file, i) => {
      const { data, info } = await sharp(file)
        .flatten({ background: "#fff" })
        .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
        .toBuffer({ resolveWithObject: true });
      const drawn = await sharp(data)
        .composite([{ input: Buffer.from(outlineSvg(boxes, i, info.width, info.height)) }])
        .jpeg({ quality: 82 })
        .toBuffer();
      return drawn.toString("base64");
    }),
  );
  return { boxes, pictures };
}

// One picture's panels, asking Claude about doubtful borders until none are left.
async function settledPanels(grey: Grey, file: Buffer, image: number, asking: Asking): Promise<{ boxes: Box[] } | { problem: string }> {
  const where = `in picture ${image + 1}`;
  const settled: Settled[] = [];
  const parts: Doubt[] = []; // lines with a border along only some of their length
  for (let round = 0; ; round++) {
    const { boxes, doubts } = findPanels(grey, image, settled);
    if (!doubts.length) {
      // Cutting the other way first should have split such a line into pieces, each asked about alone.
      const within = (d: Doubt) =>
        boxes.some((b) => {
          const [lo, size, from, length] = d.rows ? [b.y, b.h, b.x, b.w] : [b.x, b.w, b.y, b.h];
          return lo < d.at && d.at < lo + size && from < d.from + 0.03 && from + length > d.to - 0.03;
        });
      return parts.some(within) ? { problem: `a border ${where} runs only part of the way across a panel` } : { boxes };
    }
    if (round === ROUNDS || doubts.length > MOST_DOUBTS) return { problem: `too many doubtful borders ${where}` };
    const { answers, usage } = await settle(file, doubts);
    asking.usage.input += usage.input;
    asking.usage.output += usage.output;
    if (!answers) return { problem: `Claude didn't settle the doubtful borders ${where}` };
    asking.asked.push(...answers.map((a, i) => ({ image, doubt: doubts[i], ...a })));
    parts.push(...doubts.filter((_, i) => answers[i].answer === "part"));
    settled.push(...doubts.map((d, i) => ({ ...d, border: answers[i].answer === "border" })));
  }
}

// The numbered copies, as images for a Claude request.
export const asImages = (pictures: string[]) =>
  pictures.map((data) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data } }));

// Digits as strokes on a grid 4 wide and 6 high: the server has no fonts to draw text with.
const DIGITS = [
  "M1 0H3L4 1V5L3 6H1L0 5V1Z",
  "M0.8 1.4L2.2 0V6M0.6 6H3.8",
  "M0 1L1 0H3L4 1V2L0 6H4",
  "M0 0H4L2 2.4H3L4 3.4V5L3 6H1L0 5",
  "M3 6V0L0 4H4",
  "M4 0H0V2.6H3L4 3.6V5L3 6H0",
  "M3.6 0H1.4L0 1.6V5L1 6H3L4 5V3.6L3 2.6H0",
  "M0 0H4L1.4 6",
  "M1 0H3L4 1V2L3 2.8H1L0 2V1ZM1 2.8H3L4 3.8V5L3 6H1L0 5V3.8Z",
  "M0.4 6H2.6L4 4.4V1L3 0H1L0 1V2.4L1 3.4H4",
];

function outlineSvg(boxes: Box[], image: number, width: number, height: number): string {
  const u = height / 330; // size of a digit's grid square
  const marks = boxes.map((b, i) => {
    if (b.image !== image) return "";
    const x = b.x * width;
    const y = b.y * height;
    const digits = [...String(i + 1)].map(Number);
    const badge = `<rect x="${x}" y="${y}" width="${(digits.length * 6 + 2) * u}" height="${10 * u}" fill="#e6005c"/>`;
    const number = digits
      .map((d, k) => `<path transform="translate(${x + (2 + k * 6) * u} ${y + 2 * u}) scale(${u})" d="${DIGITS[d]}" fill="none" stroke="#fff" stroke-width="1" stroke-linejoin="round"/>`)
      .join("");
    return `<rect x="${x}" y="${y}" width="${b.w * width}" height="${b.h * height}" fill="none" stroke="#e6005c" stroke-width="${1.2 * u}"/>${badge}${number}`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${marks.join("")}</svg>`;
}

const SEAM = 0.02; // boxes may overlap this much (a share of the picture) and still sit in different tiers or columns

// The order panels are read in, worked out from where their boxes sit, by the same rule as
// ORDER_RULE: pictures in turn; within one, tiers top to bottom; within a tier, columns
// right to left; within a column, its own tiers top to bottom, and so on. Returns positions in `boxes`.
export function readingOrder(boxes: Box[]): number[] {
  const all = boxes.map((b, i) => ({ b, i }));
  const images = [...new Set(boxes.map((b) => b.image))].sort((m, n) => m - n);
  return images.flatMap((image) => order(all.filter((e) => e.b.image === image), "tiers"));
}

type Entry = { b: Box; i: number };

function order(entries: Entry[], first: "tiers" | "columns", tried = false): number[] {
  if (entries.length <= 1) return entries.map((e) => e.i);
  const groups = first === "tiers" ? split(entries, (b) => b.y, (b) => b.y + b.h) : split(entries, (b) => b.x, (b) => b.x + b.w).reverse();
  if (groups.length > 1) return groups.flatMap((g) => order(g, first === "tiers" ? "columns" : "tiers"));
  if (!tried) return order(entries, first === "tiers" ? "columns" : "tiers", true);
  // Neither way divides them (boxes crossing each other): top first, then right first.
  return [...entries].sort((m, n) => m.b.y - n.b.y || n.b.x + n.b.w - (m.b.x + m.b.w)).map((e) => e.i);
}

// Groups boxes into bands along one direction: a box starts a new band when it begins past the end of
// every box before it (give or take SEAM). Bands come out in order, top or left first.
function split(entries: Entry[], start: (b: Box) => number, end: (b: Box) => number): Entry[][] {
  const sorted = [...entries].sort((m, n) => start(m.b) - start(n.b));
  const groups: Entry[][] = [];
  let reach = -Infinity;
  for (const e of sorted) {
    if (start(e.b) >= reach - SEAM) groups.push([]);
    groups[groups.length - 1].push(e);
    reach = Math.max(reach, end(e.b));
  }
  return groups;
}

// One panel per box, in order, with the lines placed in it (a line's panel counts from 1). Null when
// a line is in a panel that doesn't exist. Panels with no words are kept, so numbers match the art.
export function fillPanels(boxes: Box[], placed: { line: Line; panel: number }[]): Panel[] | null {
  if (placed.some((p) => !Number.isInteger(p.panel) || p.panel < 1 || p.panel > boxes.length)) return null;
  return boxes.map((box, i) => ({ panel: i + 1, lines: placed.filter((p) => p.panel === i + 1).map((p) => p.line), box }));
}

const placeSchema = {
  type: "object",
  properties: {
    ...outlineCheckSchema,
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: { line: { type: "integer" }, panel: { type: "integer" } },
        required: ["line", "panel"],
        additionalProperties: false,
      },
    },
  },
  required: ["outlines", "outline_problem", "lines"],
  additionalProperties: false,
} as const;

const client = new Anthropic();

// boxes, placed (line number to panel number) and asked are for the outline script's debug files.
export type LocateResult = {
  panels: Panel[] | null; // the strip's panels with boxes, or null when they couldn't be placed
  problem?: string;
  boxes?: Box[];
  placed?: { line: number; panel: number }[];
  asked?: Asked[];
  usage?: Usage;
};

// Outlines a strip that's already translated, moving its saved lines into the panels found in the
// art. Lines keep their wording, readings and order. Sonnet is enough to say where each line is.
export async function locatePanels(imageUrls: string[], saved: Panel[]): Promise<LocateResult> {
  const found = await outlinePanels(imageUrls);
  const { asked } = found;
  if ("problem" in found) return { panels: null, problem: found.problem, asked, usage: found.usage };
  const { boxes, pictures } = found;
  const lines = saved.flatMap((p) => p.lines);
  const response = await client.beta.messages.create({
    model: "claude-sonnet-5-5",
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: [{ model: "claude-sonnet-5" }],
    output_config: { effort: "low", format: { type: "json_schema", schema: placeSchema } },
    messages: [
      {
        role: "user",
        content: [
          ...asImages(pictures),
          {
            type: "text",
            text: `These are numbered copies of a Japanese web manga strip.\n${OUTLINE_RULE}\nThe strip's lines are listed below, roughly in reading order. In "lines", give every line once: its "line" number and the number of the "panel" it's in.\n\n${JSON.stringify(lines.map((l, i) => ({ line: i + 1, speaker: l.speaker, ja: l.ja })))}`,
          },
        ],
      },
    ],
  });
  const usage = { input: found.usage.input + response.usage.input_tokens, output: found.usage.output + response.usage.output_tokens };
  if (response.stop_reason === "refusal") return { panels: null, problem: "Claude declined", boxes, asked, usage };
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let out: { outlines: "good" | "bad"; outline_problem: string; lines: { line: number; panel: number }[] };
  try {
    out = JSON.parse(text);
  } catch {
    return { panels: null, problem: "Claude's answer was unreadable", boxes, asked, usage };
  }
  const rest = { boxes, placed: out.lines, asked, usage };
  if (out.outlines !== "good") return { panels: null, problem: `outlines don't match the art: ${out.outline_problem || "no reason given"}`, ...rest };
  const panelOf = new Map(out.lines.map((l) => [l.line, l.panel]));
  // A saved line with no Japanese can't be found in the art; it stays with the line before it.
  lines.forEach((l, i) => {
    if (!l.ja.trim() && !panelOf.has(i + 1)) panelOf.set(i + 1, panelOf.get(i) ?? out.lines[0]?.panel ?? 1);
  });
  const lost = lines.findIndex((_, i) => !panelOf.has(i + 1));
  if (lost >= 0) return { panels: null, problem: `line ${lost + 1} wasn't placed in a panel`, ...rest };
  const panels = fillPanels(
    boxes,
    lines.map((line, i) => ({ line, panel: panelOf.get(i + 1)! })),
  );
  return panels ? { panels, ...rest } : { panels: null, problem: "a line was placed in a panel that doesn't exist", ...rest };
}
