// Keeps the translations (text only) and the last post id seen, in one private Vercel Blob file.
import { get, put } from "@vercel/blob";
import type { Panel } from "./translate";
import type { XPost } from "./x";

// images: the strip's picture addresses on X's own image server (nothing is downloaded); [] if X no longer has the post.
// editedAt is set when the reader corrects the text by hand.
export type Comic = {
  postId: string;
  url: string;
  postedAt: string;
  images?: string[];
  panels: Panel[];
  note: string;
  translatedAt: string;
  editedAt?: string;
};
// A month being fetched: strips still to translate, and ones that failed and can be retried,
// kept so a second press doesn't pay X again.
export type Backfill = {
  month: string;
  found: number;
  pending: XPost[];
  failed?: { post: XPost; reason: "unreadable" | "error" }[];
  via?: "search" | "timeline"; // how the month was read from X
};
// finished: months that Fetch a month read in full after the month ended, with every strip saved,
// so a later press doesn't read them from X again.
// via "search" marks a record made from full-archive search; older records came from the timeline,
// which can stop partway through a month, so they aren't trusted.
export type FinishedMonth = { found: number; at: string; via?: "search" };
export type State = {
  sinceId: string | null;
  userId?: string;
  comics: Comic[];
  backfill?: Backfill;
  finished?: Record<string, FinishedMonth>;
};

const PATH = "chiikawa/state.json";

export async function loadState(): Promise<State> {
  // Read from storage, not the CDN cache: the file changes every few seconds during a fetch,
  // and a cached copy made each step repeat the strip before it.
  const result = await get(PATH, { access: "private", useCache: false });
  if (!result) return { sinceId: null, comics: [] };
  const text = await new Response(result.stream).text();
  const state = JSON.parse(text) as State;
  state.comics = dedupe(state.comics).map(yoroi);
  return state;
}

// Early translations called Yoroi "Armoured Guy" (or "the armored guys"); use the name everywhere.
// Like dedupe, this fixes what's read and the next save writes the fixed copy.
// "the armoured guy" → "Yoroi", "the armoured guys" → "the Yoroi", "an armoured knight" → "a Yoroi".
const ARMOURED = /\b(?:(the|a|an) )?armou?red (guys?|dudes?|m[ae]n|knights?)\b/gi;
export const toYoroi = (text: string) =>
  text.replace(ARMOURED, (_m, article: string | undefined, noun: string) => {
    if (!article) return "Yoroi";
    const capital = article[0] === article[0].toUpperCase();
    if (/^an?$/i.test(article)) return `${capital ? "A" : "a"} Yoroi`;
    return /s$|men$/i.test(noun) ? `${article} Yoroi` : "Yoroi";
  });
function yoroi(c: Comic): Comic {
  if (!/armou?red/i.test(JSON.stringify([c.panels, c.note]))) return c;
  return {
    ...c,
    note: c.note && toYoroi(c.note),
    panels: c.panels.map((p) => ({ ...p, lines: p.lines.map((l) => ({ ...l, speaker: toYoroi(l.speaker), en: toYoroi(l.en) })) })),
  };
}

// One strip per post. Keeps a hand-corrected copy if there is one, otherwise the first saved.
// Clears duplicates left by stale reads; the next save writes the cleaned list.
function dedupe(comics: Comic[]): Comic[] {
  const byId = new Map<string, Comic>();
  for (const c of comics) {
    const kept = byId.get(c.postId);
    if (!kept || (!kept.editedAt && c.editedAt)) byId.set(c.postId, c);
  }
  return byId.size === comics.length ? comics : comics.filter((c) => byId.get(c.postId) === c);
}

export async function saveState(state: State): Promise<void> {
  await put(PATH, JSON.stringify(state), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });
}
