// Finds the panels in a strip's art from the black borders drawn around them. The picture is cut in
// two along its clearest border, then each piece along its own clearest border, and so on; the
// pieces left are the panels. Borders that bubbles and figures mostly hide are returned as doubts, for
// someone who can see the picture to settle (borders.ts). Taking the clearest first matters: a border
// under one column of panels only reaches across once the column has been cut away from its neighbours.
import type { Box } from "./panels";

// A picture as one byte of brightness per pixel (0 black, 255 white), row by row.
export type Grey = { data: Uint8Array; width: number; height: number };

// Shares are of the picture's width or height unless they say otherwise. Adjustable so they can be
// tried against strips whose panels are known.
export const tune = {
  ink: 60, // a pixel darker than this is ink
  thin: 0.004, // strokes thinner than this are figures and lettering, not borders
  thick: 0.02, // strokes thicker than this are dark art, not borders
  fill: 0.1, // ...unless they're this thick: a black panel, whose edges stand in for its border
  wobble: 0.003, // borders are hand-drawn and slant: ink this far to either side counts as on the line
  run: 0.04, // only unbroken stretches this long (share of the piece) count towards a border
  clear: 0.6, // a line this complete (share of the piece) beside a panel's own edge is its frame
  covered: 0.55, // and one only this complete, if what covers it is bright, like a speech bubble
  bright: 235, // how bright that is
  sure: 0.68, // a border this complete is taken as it is
  hidden: 0.5, // one less complete than that, but more than this, is doubtful
  edge: 0.6, // so is the edge of black art that's this straight and complete: black panels have no line of their own
  drawn: 0.005, // a clear line thinner than this (share of the picture's width) is a bubble or a figure if it runs down
  faint: 0.004, // and a doubtful one if it's thinner than this
  straight: 0.025, // a doubtful line must run straight and heavy for this long (share of the picture's width)
  left: 0.04, // so is one with only this much showing (share of the picture), left inside a panel
  heavy: 0.0055, // how thick that stretch must be, as a share of the picture's width
  inside: 0.1, // and how far in from the panel's sides it must be
  slim: 0.09, // a piece at the picture's edge narrower or shorter than this is page, whatever's on it
};
const MIN = 0.06; // nothing narrower or shorter than this is a panel

// Where borders could run, 1 or 0 per pixel: `rows` for lines across, `cols` for lines down.
// The edges of black art are kept apart from drawn lines, and so is a map that takes in finer lines,
// for finding what to ask about.
type Maps = { lines: Uint8Array; fine: Uint8Array; edges: Uint8Array };
type Lines = { g: Grey; rows: Maps; cols: Maps };
type Job = Lines & { settled: Settled[]; doubts: Doubt[]; out: Region[] };
type Region = { x0: number; y0: number; x1: number; y1: number };
type Cut = { rows: boolean; from: number; to: number; score: number; edge?: boolean }; // score: how clear the border is; edge: of black art

// A line that may or may not be a border between panels, in fractions of the picture. It runs across
// at height `at` when `rows`, or down at that distance from the left, from `from` to `to`; the piece
// it would cut reaches from `lo` to `hi` the other way.
export type Doubt = { rows: boolean; at: number; from: number; to: number; lo: number; hi: number };
// A doubt settled: whether the line is a border.
export type Settled = Doubt & { border: boolean };

// The panels in one picture, as boxes on picture `image`, in no particular order, going by what's
// `settled` already. While there are `doubts`, the boxes are a guess that takes them all for borders.
export function findPanels(g: Grey, image = 0, settled: Settled[] = []): { boxes: Box[]; doubts: Doubt[] } {
  const job: Job = { g, rows: strokes(g, true), cols: strokes(g, false), settled, doubts: [], out: [] };
  const whole = { x0: 0, y0: 0, x1: g.width, y1: g.height };
  divide(job, whole, 0);
  // A drawing on a plain page has no borders and can pass for a margin: it's one panel.
  if (!job.out.length) job.out.push(whole);
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const boxes = job.out.map((p) => ({
    image,
    x: r(p.x0 / g.width),
    y: r(p.y0 / g.height),
    w: r((p.x1 - p.x0) / g.width),
    h: r((p.y1 - p.y0) / g.height),
  }));
  return { boxes, doubts: job.doubts };
}

// What's known of a cut the art doesn't show clearly. One nobody has settled yet is noted as a doubt.
function ask(job: Job, r: Region, c: Cut): "border" | "not" | "unknown" {
  const [across, along] = c.rows ? [job.g.height, job.g.width] : [job.g.width, job.g.height];
  const [lo, hi, from, to] = c.rows ? [r.y0, r.y1, r.x0, r.x1] : [r.x0, r.x1, r.y0, r.y1];
  const d: Doubt = { rows: c.rows, at: (c.from + c.to) / 2 / across, from: from / along, to: to / along, lo: lo / across, hi: hi / across };
  const same = (s: Doubt) => s.rows === d.rows && Math.abs(s.at - d.at) < 0.01 && Math.abs(s.from - d.from) < 0.03 && Math.abs(s.to - d.to) < 0.03;
  const known = job.settled.find(same);
  if (known) return known.border ? "border" : "not";
  if (!job.doubts.some(same)) job.doubts.push(d);
  return "unknown";
}

// Ink in strokes of a border's thickness, measured across the line being looked for, then spread by
// the wobble so that a slanting border still reads as one straight line. And, apart, the edges of
// anything black that's thicker.
function strokes(g: Grey, rows: boolean): Maps {
  const length = rows ? g.height : g.width; // across the line
  const along = rows ? g.width : g.height;
  const step = rows ? g.width : 1;
  const next = rows ? 1 : g.width;
  const thin = Math.max(1, Math.round(tune.thin * length));
  const finest = Math.max(1, Math.round(tune.thin * Math.min(g.width, g.height)));
  const thick = tune.thick * length;
  const fill = tune.fill * length;
  const by = Math.round(tune.wobble * length);
  const lines = new Uint8Array(g.width * g.height);
  const fine = new Uint8Array(g.width * g.height);
  const edges = new Uint8Array(g.width * g.height);
  const line = new Uint8Array(length);
  const thinner = new Uint8Array(length);
  const edge = new Uint8Array(length);
  const spread = (from: Uint8Array, to: Uint8Array, l: number) => {
    let until = -1;
    for (let p = 0; p < length + by; p++) {
      if (p < length && from[p]) until = p + 2 * by;
      if (p >= by && p <= until) to[l * next + (p - by) * step] = 1;
    }
  };
  for (let l = 0; l < along; l++) {
    line.fill(0);
    thinner.fill(0);
    edge.fill(0);
    for (let p = 0; p < length; p++) {
      let end = p;
      while (end < length && g.data[l * next + end * step] < tune.ink) end++;
      const size = end - p;
      if (size >= finest && size <= thick) {
        thinner.fill(1, p, end);
        if (size >= thin) line.fill(1, p, end);
      } else if (size > thick) {
        for (const map of size >= fill ? [line, thinner, edge] : [edge]) {
          map.fill(1, p, p + thin);
          map.fill(1, end - thin, end);
        }
      }
      p = end;
    }
    spread(line, lines, l);
    spread(thinner, fine, l);
    spread(edge, edges, l);
  }
  return { lines, fine, edges };
}

// How much of one row (or column) of a piece is marked in a map, counting only long unbroken
// stretches; and how much of the rest is bright.
function look(g: Grey, map: Uint8Array, rows: boolean, at: number, from: number, to: number): { score: number; bright: number } {
  const least = tune.run * (to - from);
  let found = 0;
  let bright = 0;
  let start = -1;
  for (let q = from; q <= to; q++) {
    const i = rows ? at * g.width + q : q * g.width + at;
    if (q < to && map[i]) {
      if (start < 0) start = q;
      continue;
    }
    if (start >= 0 && q - start >= least) found += q - start;
    start = -1;
    if (q < to && g.data[i] >= tune.bright) bright++;
  }
  const length = to - from;
  return { score: found / length, bright: found < length ? bright / (length - found) : 1 };
}

// What a line across a piece has to show: "clear" for a frame, less for a "hidden" border, and for
// the "edge" of black art.
const enough = {
  clear: (score: number, bright: number) => score >= tune.clear || (score >= tune.covered && bright >= 0.7),
  hidden: (score: number) => score >= tune.hidden,
  edge: (score: number) => score >= tune.edge,
};

// The lines of one kind across a piece one way: each band of rows (or columns) around a line.
function borders(l: Lines, r: Region, rows: boolean, kind: keyof typeof enough): Cut[] {
  const [lo, hi, from, to] = rows ? [r.y0, r.y1, r.x0, r.x1] : [r.x0, r.x1, r.y0, r.y1];
  const edge = kind === "edge";
  const map = (rows ? l.rows : l.cols)[edge ? "edges" : kind === "hidden" ? "fine" : "lines"];
  const cuts: Cut[] = [];
  let band: Cut | null = null;
  for (let p = lo; p <= hi; p++) {
    const s = p < hi ? look(l.g, map, rows, p, from, to) : null;
    if (s && enough[kind](s.score, s.bright)) {
      band ??= { rows, from: p, to: p, score: 0, edge };
      band.to = p + 1;
      band.score = Math.max(band.score, s.score);
    } else if (band) {
      cuts.push(band);
      band = null;
    }
  }
  return cuts;
}

// How thick the strokes along a cut usually are, as a share of the picture's width. Null when there
// are hardly any: the edge of a black panel.
function thickness(g: Grey, r: Region, c: Cut): number | null {
  const [lo, hi, from, to] = c.rows ? [r.y0, r.y1, r.x0, r.x1] : [r.x0, r.x1, r.y0, r.y1];
  const max = tune.thick * (c.rows ? g.height : g.width);
  const sizes: number[] = [];
  for (let q = from; q < to; q++) {
    const ink = (p: number) => p >= lo && p < hi && g.data[c.rows ? p * g.width + q : q * g.width + p] < tune.ink;
    let best = 0;
    for (let p = c.from; p < c.to; p++) {
      if (!ink(p)) continue;
      let a = p;
      let b = p;
      while (ink(a - 1)) a--;
      while (ink(b)) b++;
      if (b - a <= max) best = Math.max(best, b - a);
      p = b;
    }
    if (best) sizes.push(best);
  }
  if (sizes.length < 0.3 * (to - from)) return null;
  return sizes.sort((a, b) => a - b)[sizes.length >> 1] / g.width;
}

// The longest stretch of a cut that's a straight, heavy stroke, as a share of the picture's width.
// Borders have one even where they're mostly covered; outlines of bubbles and figures bend away.
function straightest(g: Grey, r: Region, c: Cut): number {
  const [lo, hi, from, to] = c.rows ? [r.y0, r.y1, r.x0, r.x1] : [r.x0, r.x1, r.y0, r.y1];
  const max = tune.thick * (c.rows ? g.height : g.width);
  const min = tune.heavy * 0.95 * g.width;
  const drift = 0.004 * g.width;
  const center = (c.from + c.to) / 2;
  const reach = Math.max(0.012 * g.width, (c.to - c.from) / 2);
  let best = 0;
  let length = 0;
  let gap = 0;
  let first = 0; // the stroke's middle where the stretch starts
  for (let q = from; q < to; q++) {
    const ink = (p: number) => p >= lo && p < hi && g.data[c.rows ? p * g.width + q : q * g.width + p] < tune.ink;
    let middle: number | null = null;
    for (let p = Math.floor(center - reach); p <= center + reach; p++) {
      if (!ink(p)) continue;
      let a = p;
      let b = p;
      while (ink(a - 1)) a--;
      while (ink(b)) b++;
      const m = (a + b) / 2;
      const aim = length ? first : center;
      if (b - a >= min && b - a <= max && (middle === null || Math.abs(m - aim) < Math.abs(middle - aim))) middle = m;
      p = b;
    }
    if (middle !== null && (!length || Math.abs(middle - first) <= drift)) {
      if (!length) first = middle;
      length++;
      gap = 0;
    } else if (length && ++gap > 3) length = gap = 0;
    best = Math.max(best, length);
  }
  return best / g.width;
}

// Whether there's only black page between a cut and the picture's edge, on the side before or after
// it. Nothing else may show: a black panel next to it has at least some lettering.
function blackPage(g: Grey, r: Region, c: Cut, before: boolean): boolean {
  const [from, to] = c.rows ? [r.x0, r.x1] : [r.y0, r.y1];
  const [a, b] = before ? [0, c.from] : [c.to, c.rows ? g.height : g.width];
  let black = 0;
  let n = 0;
  for (let p = a; p < b; p += 2)
    for (let q = from; q < to; q += 2) {
      if (g.data[c.rows ? p * g.width + q : q * g.width + p] < tune.ink) black++;
      n++;
    }
  return n > 0 && black >= 0.998 * n;
}

// The page around the art: at the picture's edge, and slim or nearly all one colour.
function isMargin(g: Grey, r: Region): boolean {
  const beside = r.x0 === 0 || r.x1 === g.width;
  const above = r.y0 === 0 || r.y1 === g.height;
  if (!beside && !above) return false;
  if ((beside && r.x1 - r.x0 < tune.slim * g.width) || (above && r.y1 - r.y0 < tune.slim * g.height)) return true;
  const counts = new Array<number>(16).fill(0);
  let n = 0;
  for (let y = r.y0; y < r.y1; y += 3)
    for (let x = r.x0; x < r.x1; x += 3) {
      counts[g.data[y * g.width + x] >> 4]++;
      n++;
    }
  // Neighbouring shades count together, so a colour on the line between two isn't split.
  return Math.max(...counts.map((c, i) => c + (counts[i + 1] ?? 0))) >= 0.9 * n;
}

// Cuts along straight, border-thick strokes that run in from one side of a piece, well away from the
// sides beside it: what's left of a border when a bubble or a figure covers the rest. The outlines of
// figures are thinner, or bend away. Longest first; the score is the share of the piece they run.
function bordersLeft(g: Grey, r: Region): Cut[] {
  const cuts: Cut[] = [];
  for (const rows of [true, false]) {
    const [lo, hi, from, to] = rows ? [r.y0, r.y1, r.x0, r.x1] : [r.x0, r.x1, r.y0, r.y1];
    const [across, along] = rows ? [g.height, g.width] : [g.width, g.height];
    const ink = (p: number, q: number) => g.data[rows ? p * g.width + q : q * g.width + p] < tune.ink;
    const min = tune.heavy * g.width;
    const max = tune.thick * across;
    const aside = tune.inside * across;
    for (const step of [1, -1]) {
      const start = step > 0 ? from + 3 : to - 4; // just clear of the panel's own border
      for (let p = Math.ceil(lo + aside); p < hi - aside; p++) {
        if (!ink(p, start) || ink(p - 1, start)) continue;
        let first = p; // the stroke's middle where it starts, and where it has got to
        let middle = p;
        let length = 0;
        let total = 0; // of its thickness so far
        let low = p; // the band it has covered
        let high = p + 1;
        for (let q = start; q >= from && q < to; q += step) {
          const near = [0, -1, 1, -2, 2].map((d) => Math.round(middle) + d).find((k) => ink(k, q));
          if (near === undefined) break;
          let a = near;
          let b = near + 1;
          while (a > lo && ink(a - 1, q)) a--;
          while (b < hi && ink(b, q)) b++;
          const size = b - a;
          if (size > max || (length > 8 && (size > (2.2 * total) / length || size < total / length / 2.2))) break;
          middle = (a + b) / 2;
          if (!length) first = middle;
          if (Math.abs(middle - first) > 0.006 * across) break;
          total += size;
          low = Math.min(low, a);
          high = Math.max(high, b);
          length++;
        }
        if (length >= tune.left * along && total / length >= min) cuts.push({ rows, from: low, to: high, score: length / (to - from) });
      }
    }
  }
  return cuts.sort((a, b) => b.score - a.score);
}

// Cuts a piece into panels, added to the job's.
function divide(job: Job, piece: Region, depth: number) {
  const { g } = job;
  const r = { ...piece };
  const least = { rows: MIN * g.height, cols: MIN * g.width };
  if (r.x1 - r.x0 < least.cols || r.y1 - r.y0 < least.rows) return;
  const cuts: Cut[] = [];
  for (const rows of [true, false]) {
    const min = rows ? least.rows : least.cols;
    const [lo, hi] = rows ? [r.y0, r.y1] : [r.x0, r.x1];
    const clear = borders(job, piece, rows, "clear");
    for (const c of clear) {
      // A border along the piece's own edge is its frame (or the page's): move inside it.
      if (c.from - lo < min) {
        if (rows) r.y0 = Math.max(r.y0, c.to);
        else r.x0 = Math.max(r.x0, c.to);
      } else if (hi - c.to < min) {
        if (rows) r.y1 = Math.min(r.y1, c.from);
        else r.x1 = Math.min(r.x1, c.from);
      } else cuts.push(c);
    }
    for (const c of [...borders(job, piece, rows, "hidden"), ...borders(job, piece, rows, "edge")]) {
      // These are too weak for a frame: near the piece's own edge, or the page's, they're left alone.
      const size = rows ? g.height : g.width;
      const before = lo === 0 ? tune.slim * size : min;
      const after = hi === size ? tune.slim * size : min;
      if (c.from - lo < before || hi - c.to < after) continue;
      if (!clear.some((k) => k.from < c.to && c.from < k.to)) cuts.push(c);
    }
  }
  // A black page around the art is no panel either, however wide.
  for (const c of cuts) {
    if (blackPage(g, piece, c, true)) {
      if (c.rows) r.y0 = Math.max(r.y0, c.to);
      else r.x0 = Math.max(r.x0, c.to);
    } else if (blackPage(g, piece, c, false)) {
      if (c.rows) r.y1 = Math.min(r.y1, c.from);
      else r.x1 = Math.min(r.x1, c.from);
    }
  }
  const moved = r.x0 !== piece.x0 || r.x1 !== piece.x1 || r.y0 !== piece.y0 || r.y1 !== piece.y1;
  if (depth > 40) {
    job.out.push(r);
    return;
  }
  // Inside its frame a piece's borders measure differently, so look again before cutting.
  if (moved) return divide(job, r, depth + 1);
  // The clearest border first; then, when none is left, what may be the remains of one.
  const sure = (c: Cut) => !c.edge && c.score >= tune.sure;
  cuts.sort((a, b) => Number(sure(b)) - Number(sure(a)) || b.score - a.score);
  let cut = cuts.find((c) => {
    const size = c.edge ? null : thickness(g, r, c);
    if (size !== null && size < (sure(c) ? tune.drawn : tune.faint)) {
      // Bubbles are tall and figures upright, so it's lines down that they're mistaken for.
      if (!c.rows) return false;
    } else if (sure(c)) return true;
    if (!c.edge && straightest(g, r, c) < tune.straight) return false;
    return ask(job, r, c) !== "not";
  });
  if (!cut) {
    if (isMargin(g, r)) return;
    cut = bordersLeft(g, r).find((c) => ask(job, r, c) !== "not");
  }
  if (!cut) {
    job.out.push(r);
    return;
  }
  divide(job, cut.rows ? { ...r, y1: cut.from } : { ...r, x1: cut.from }, depth + 1);
  divide(job, cut.rows ? { ...r, y0: cut.to } : { ...r, x0: cut.to }, depth + 1);
}
