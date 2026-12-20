// "Fetch a month": reads one calendar month of posts from X once, then the browser asks for
// one strip at a time, so it can show progress and every request stays well inside Vercel's time limit.
import { fetchPostsBetween, lookupUserId, searchPostsBetween, SearchRefused, type WindowStats } from "./x";
import { translateStrip, type TranslateModel } from "./translate";
import { loadState, saveState, type Backfill, type FinishedMonth, type State } from "./store";
import { TZ } from "./timezone";

// Where a month's fetch stands. failed lists strips that couldn't be translated, oldest first.
export type FetchSummary = {
  month: string;
  found: number;
  left: number;
  next?: string; // when the next strip to translate was posted
  failed: { postedAt: string; reason: FailReason }[];
};
export type FailReason = "unreadable" | "error";
// savedAt is set when the month was already finished, so X wasn't asked again.
// check says what X returned for the month, so a month with no strips can be explained.
export type MonthCheck = {
  from: string;
  to: string;
  via: "search" | "timeline";
  posts: number;
  withPictures: number;
  pages: number;
  notes: string[];
};
export type StartResult =
  | (FetchSummary & { error?: undefined; savedAt?: string; check?: MonthCheck })
  | { month: string; error: "bad" | "future" | "x" };
export type StepResult =
  | { outcome: "added" | "skipped" | "failed"; postedAt: string; reason?: FailReason; summary: FetchSummary }
  | { outcome: "done"; summary: FetchSummary }
  | { outcome: "nojob" };

// How far the reader's time zone is ahead of UTC at a moment, in ms (negative west of it).
function offsetMs(utcMs: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(utcMs))
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utcMs;
}

// Midnight on the 1st of a month in the reader's time zone, as a UTC time. month may be 13 (January next year).
function monthStart(year: number, month: number): number {
  const guess = Date.UTC(year, month - 1, 1);
  return guess - offsetMs(guess - offsetMs(guess));
}

// X wants YYYY-MM-DDTHH:mm:ssZ, without milliseconds.
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

export const summarize = (job: Backfill): FetchSummary => ({
  month: job.month,
  found: job.found,
  left: job.pending.length,
  next: job.pending[0]?.createdAt,
  failed: (job.failed ?? []).map((f) => ({ postedAt: f.post.createdAt, reason: f.reason })),
});

// A month counts as over a minute after it ends in the reader's time zone; until then new strips can still arrive.
function monthOver(month: string): boolean {
  const [y, m] = month.split("-").map(Number);
  return monthStart(y, m + 1) < Date.now() - 60_000;
}

// Records a month as finished once it is over, X was read in full and every strip is saved.
// Only a month read with full-archive search counts: the timeline can stop partway through a month.
function markFinished(state: State, job: Backfill) {
  if (job.via !== "search") return;
  if (!monthOver(job.month) || job.found === 0 || job.pending.length > 0 || (job.failed ?? []).length > 0) return;
  (state.finished ??= {})[job.month] = { found: job.found, at: new Date().toISOString(), via: "search" };
}

// Finds the month's strips on X and keeps the ones not saved yet as a job.
// A finished record counts only if every strip it found is still saved. Earlier stale reads could
// drop a strip after the month was recorded; such a month is read from X again.
function trustedFinish(state: State, month: string): FinishedMonth | undefined {
  const done = state.finished?.[month];
  if (done?.via !== "search") return undefined;
  const saved = state.comics.filter((c) => c.postedAt && monthKey(c.postedAt) === month).length;
  return saved >= done.found ? done : undefined;
}

// X is read once per month: pressing again picks an unfinished job up where it stopped, and a
// finished month answers from its record unless recheck is set.
export async function startMonth(month: string, recheck = false): Promise<StartResult> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { month, error: "bad" };
  const state = await loadState();
  if (state.backfill?.month === month) return summarize(state.backfill);
  const done = trustedFinish(state, month);
  if (done && !recheck) return { month, found: done.found, left: 0, failed: [], savedAt: done.at };

  const [y, m] = month.split("-").map(Number);
  const start = monthStart(y, m);
  const end = monthStart(y, m + 1);
  if (start > Date.now()) return { month, error: "future" };
  // Checking again starts from what X says now; the month is recorded again if it still holds.
  if (state.finished?.[month]) delete state.finished[month];
  let posts;
  const stats: WindowStats = { pages: 0, returned: 0, notes: [] };
  const from = iso(start);
  // X refuses an end time that isn't safely in the past, so the current month runs to now.
  const to = end < Date.now() - 60_000 ? iso(end) : undefined;
  let via: "search" | "timeline" = "search";
  try {
    try {
      // Full-archive search reaches any month; the timeline only the last ~3,200 posts.
      posts = await searchPostsBetween("ngnchiikawa", from, to, stats);
    } catch (e) {
      if (!(e instanceof SearchRefused)) throw e;
      console.error("fetch-month", month, "search refused, using the timeline:", e.message);
      via = "timeline";
      stats.notes.push("X didn't allow full-archive search for this app, so only recent months can be reached.");
      const userId = process.env.X_USER_ID || state.userId || (await lookupUserId("ngnchiikawa"));
      state.userId = userId;
      posts = await fetchPostsBetween(userId, from, to, stats);
    }
  } catch (e) {
    console.error("fetch-month", month, "X request failed:", String(e).slice(0, 400));
    return { month, error: "x" };
  }
  const strips = posts.filter((p) => p.imageUrls.length > 0);
  const check: MonthCheck = {
    from,
    to: to ?? "now",
    via,
    posts: stats.returned,
    withPictures: strips.length,
    pages: stats.pages,
    notes: stats.notes,
  };
  console.log("fetch-month", month, JSON.stringify(check));
  const have = new Set(state.comics.map((c) => c.postId));
  const job: Backfill = {
    month,
    found: strips.length,
    pending: strips.filter((p) => !have.has(p.id)).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1)),
    failed: [],
    via,
  };
  // A month with nothing new leaves no job behind; the summary still says how many were found.
  // Saving here also keeps the user id, so later presses don't look it up on X again.
  if (job.pending.length > 0) state.backfill = job;
  else if (state.backfill) delete state.backfill;
  markFinished(state, job);
  await saveState(state);
  return { ...summarize(job), check };
}

// Translates the next strip of the month's job and saves it straight away.
export async function translateNext(month: string, model?: TranslateModel): Promise<StepResult> {
  const state = await loadState();
  const job = state.backfill;
  if (!job || job.month !== month) return { outcome: "nojob" };
  const post = job.pending[0];
  if (!post) return { outcome: "done", summary: summarize(job) };

  let outcome: "added" | "skipped" | "failed" = "skipped";
  let reason: FailReason | undefined;
  if (!state.comics.some((c) => c.postId === post.id)) {
    try {
      const t = await translateStrip(post.imageUrls, post.text, model);
      if (t) {
        state.comics.push({
          postId: post.id,
          url: `https://x.com/ngnchiikawa/status/${post.id}`,
          postedAt: post.createdAt,
          images: post.imageUrls,
          panels: t.panels,
          note: t.note,
          translatedAt: new Date().toISOString(),
        });
        outcome = "added";
      } else {
        outcome = "failed";
        reason = "unreadable";
      }
    } catch {
      outcome = "failed";
      reason = "error";
    }
  }
  job.pending.shift();
  if (outcome === "failed") (job.failed ??= []).push({ post, reason: reason! });
  const summary = summarize(job);
  // A finished month with nothing to retry needs no job any more.
  if (job.pending.length === 0 && summary.failed.length === 0) {
    delete state.backfill;
    markFinished(state, job);
  }
  await saveState(state);
  return { outcome, postedAt: post.createdAt, reason, summary };
}

// Puts the month's failed strips back in line to be tried again.
export async function retryFailed(month: string): Promise<FetchSummary | null> {
  const state = await loadState();
  const job = state.backfill;
  if (!job || job.month !== month) return null;
  job.pending.push(...(job.failed ?? []).map((f) => f.post));
  job.pending.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  job.failed = [];
  await saveState(state);
  return summarize(job);
}

// Where each month of a year stands, from saved data only: nothing is asked of X.
export type MonthStatus = {
  month: string;
  saved: number; // strips saved from that month
  finished: boolean; // read in full with search after it ended, so it will be skipped
  unfinishedJob: boolean; // a fetch that stopped partway, which picks up without asking X again
  future: boolean;
};

const monthKey = (iso: string) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: TZ })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}`;
};

export async function yearStatus(year: number): Promise<MonthStatus[] | null> {
  if (!Number.isInteger(year) || year < 2006 || year > 2100) return null;
  const state = await loadState();
  const now = monthKey(new Date().toISOString());
  const counts = new Map<string, number>();
  for (const c of state.comics) {
    if (!c.postedAt) continue;
    const k = monthKey(c.postedAt);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    return {
      month,
      saved: counts.get(month) ?? 0,
      finished: !!trustedFinish(state, month),
      unfinishedJob: state.backfill?.month === month,
      future: month > now,
    };
  });
}
