// Settles the borders detect.ts can't be sure of. Claude gets a close-up of each, with arrows at the
// ends of the line in question so that nothing is drawn over it, and says whether it's a border.
import Anthropic from "@anthropic-ai/sdk";
import type { Doubt } from "./detect";

// border: panels meet along the whole line, even where something covers it. part: along some of it only.
export type Answer = { line: number; why: string; answer: "border" | "part" | "none" };
export type Usage = { input: number; output: number };

const PROMPT = `Each close-up shows part of a page of a Japanese web manga, numbered in the order given. Two pink arrows in its white margins point at each other along a straight line across the close-up, from one edge of the art to the other. For each close-up, say whether that line is a border between two panels.
The borders are straight, hand-drawn black lines, thicker than the lines of the drawings, and a single line each. Speech bubbles, bursts, lettering and figures are often drawn over a border and can hide most of it, so a short stretch of thick straight line that shows on the arrows' line, above, below or between what covers it, is usually a border. Then compare the two sides: at a border the scene, its background, or the characters' size or pose changes, or the same character is drawn again. These aren't borders: the side of a speech bubble or a figure, which bends and is thinner, and the edges of things in the scene, such as doors, windows, books, cards and screens, which are often two lines close together or stop short of the edge of the art.
In "lines", give every close-up once, in order: its number as "line"; in "why", a few words on what shows along the line and what's on each side; and as "answer":
- "border" if it's a border. Being hidden along some of its length doesn't matter.
- "part" only if a border runs along some of the line, and along the rest, where nothing covers it, the art of one panel plainly carries on across the line.
- "none" if it isn't a border.`;

const schema = {
  type: "object",
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: { line: { type: "integer" }, why: { type: "string" }, answer: { type: "string", enum: ["border", "part", "none"] } },
        required: ["line", "why", "answer"],
        additionalProperties: false,
      },
    },
  },
  required: ["lines"],
  additionalProperties: false,
} as const;

const client = new Anthropic();

// One answer per doubt, in order, or null when Claude declined or left one out.
export async function settle(art: Buffer, doubts: Doubt[]): Promise<{ answers: Answer[] | null; usage: Usage }> {
  const pictures = await Promise.all(doubts.map((d) => closeUp(art, d)));
  const response = await client.beta.messages.create({
    model: "claude-sonnet-5-5",
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: [{ model: "claude-sonnet-5" }],
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    messages: [
      {
        role: "user",
        content: [
          ...pictures.flatMap((data, i) => [
            { type: "text" as const, text: `Close-up ${i + 1}:` },
            { type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data } },
          ]),
          { type: "text", text: PROMPT },
        ],
      },
    ],
  });
  const usage = { input: response.usage.input_tokens, output: response.usage.output_tokens };
  if (response.stop_reason === "refusal") return { answers: null, usage };
  try {
    const out = JSON.parse(response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("")) as { lines: Answer[] };
    const answers = doubts.map((_, i) => out.lines.find((l) => l.line === i + 1));
    return { answers: answers.every((a) => a !== undefined) ? answers : null, usage };
  } catch {
    return { answers: null, usage };
  }
}

const MARGIN = 44; // white space around the close-up, for the arrows
const ASIDE = 0.35; // how much of the picture to show on either side of the line, at most

// The art on both sides of the line, from one end of it to the other, as a JPEG (base64). It stops at
// the line's ends: the panels beyond them make a whole border look like part of one.
export async function closeUp(art: Buffer, d: Doubt): Promise<string> {
  const sharp = (await import("sharp")).default;
  const { width, height } = await sharp(art).metadata();
  const lo = Math.max(d.lo, d.at - ASIDE);
  const hi = Math.min(d.hi, d.at + ASIDE);
  const [x0, x1, y0, y1] = d.rows ? [d.from, d.to, lo, hi] : [lo, hi, d.from, d.to];
  const left = Math.round(x0 * width);
  const top = Math.round(y0 * height);
  const w = Math.round(x1 * width) - left;
  const h = Math.round(y1 * height) - top;
  const scale = Math.min(1000 / Math.max(w, h), 2);
  const W = Math.round(w * scale);
  const H = Math.round(h * scale);
  const piece = await sharp(art).flatten({ background: "#fff" }).extract({ left, top, width: w, height: h }).resize(W, H, { fit: "fill" }).toBuffer();
  const at = MARGIN + (d.rows ? d.at * height - top : d.at * width - left) * scale;
  const end = MARGIN * 2 + (d.rows ? W : H);
  // Drawn for a line across, and turned about the diagonal for a line down.
  const arrows = `<path d="M4 ${at - 13}L${MARGIN - 4} ${at}L4 ${at + 13}ZM${end - 4} ${at - 13}L${end - MARGIN + 4} ${at}L${end - 4} ${at + 13}Z" fill="#e6005c"${d.rows ? "" : ' transform="matrix(0 1 1 0 0 0)"'}/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W + MARGIN * 2}" height="${H + MARGIN * 2}">${arrows}</svg>`;
  const drawn = await sharp({ create: { width: W + MARGIN * 2, height: H + MARGIN * 2, channels: 3, background: "#fff" } })
    .composite([{ input: piece, left: MARGIN, top: MARGIN }, { input: Buffer.from(svg), left: 0, top: 0 }])
    .jpeg({ quality: 85 })
    .toBuffer();
  return drawn.toString("base64");
}
