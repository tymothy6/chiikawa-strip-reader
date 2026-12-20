"use client";
// "Fetch a month": asks the server for one strip at a time, so the page can show how far it has got,
// then says plainly what was added and what didn't work.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { fetchNextStrip, retryFailedStrips, startFetch } from "./actions";
import type { FailReason, FetchSummary, MonthCheck } from "@/lib/backfill";
import { TZ } from "@/lib/timezone";

const monthFmt = new Intl.DateTimeFormat("en-CA", { month: "long", year: "numeric", timeZone: TZ });
const dayFmt = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: TZ });
const labelFor = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return monthFmt.format(new Date(Date.UTC(y, m - 1, 15, 12)));
};
const day = (iso?: string) => (iso ? dayFmt.format(new Date(iso)) : "");
const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat("en-CA", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, i, 15))),
);
// Chiikawa started on X in 2020, so the year list starts there and ends at this year.
const FIRST_YEAR = 2020;
const YEARS = (thisMonth: string) => {
  const last = Number(thisMonth.slice(0, 4));
  return Array.from({ length: last - FIRST_YEAR + 1 }, (_, i) => String(last - i));
};
const strips = (n: number) => `${n} strip${n === 1 ? "" : "s"}`;
const REASON: Record<FailReason, string> = {
  unreadable: "Claude couldn't make out the text",
  error: "the translation service didn't answer",
};

type Ended = "complete" | "stopped" | "network" | "x" | "bad" | "future" | "signedout";
type Run = {
  phase: "finding" | "running" | "done";
  month: string;
  total: number; // strips to translate in this run
  done: number;
  added: number;
  failed: number; // strips that failed in this run
  summary?: FetchSummary;
  savedAt?: string; // set when the month was already finished and X wasn't asked
  check?: MonthCheck; // what X returned for the month
  ended?: Ended;
  startedAt: number; // when translating began, for the time left
};

// Tells the phone drawer's Dates button what to show while the drawer is closed.
function badge(label: string | null) {
  window.dispatchEvent(new CustomEvent("fetch-progress", { detail: label }));
}

export function MonthFetcher({ thisMonth, job }: { thisMonth: string; job: FetchSummary | null }) {
  const router = useRouter();
  const [month, setMonth] = useState(job?.month ?? thisMonth);
  const [run, setRun] = useState<Run | null>(null);
  const stop = useRef(false);
  const busy = run?.phase === "finding" || run?.phase === "running";

  // Picking a year keeps the month, unless that month hasn't happened yet.
  function pick(y: string, mm: string) {
    const next = `${y}-${mm}` > thisMonth ? thisMonth : `${y}-${mm}`;
    setMonth(next);
    if (!busy) setRun(null);
  }

  // Leaving the page mid-run pauses it; say so before they go.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  async function go(m: string, retry = false, recheck = false) {
    stop.current = false;
    const base: Run = { phase: "finding", month: m, total: 0, done: 0, added: 0, failed: 0, startedAt: Date.now() };
    setRun(base);
    badge("Finding…");

    let summary: FetchSummary | null = null;
    try {
      if (retry) summary = await retryFailedStrips(m);
      if (!summary) {
        const r = await startFetch(m, recheck);
        if (r.error) {
          setRun({ ...base, phase: "done", ended: r.error });
          badge("Needs a look");
          return;
        }
        if (r.savedAt) {
          setRun({ ...base, phase: "done", ended: "complete", summary: r, savedAt: r.savedAt });
          badge("Done");
          return;
        }
        summary = r;
        base.check = r.check;
      }
    } catch {
      setRun({ ...base, phase: "done", ended: "network" });
      badge("Needs a look");
      return;
    }

    let cur: Run = { ...base, phase: "running", total: summary.left, summary, startedAt: Date.now() };
    setRun(cur);
    let ended: Ended = "complete";
    while (cur.done < cur.total) {
      if (stop.current) {
        ended = "stopped";
        break;
      }
      badge(`${cur.done + 1} of ${cur.total}`);
      let step;
      try {
        step = await fetchNextStrip(m);
      } catch {
        ended = "network";
        break;
      }
      if (step.outcome === "signedout") {
        ended = "signedout";
        break;
      }
      if (step.outcome === "nojob" || step.outcome === "done") break;
      cur = {
        ...cur,
        done: cur.done + 1,
        added: cur.added + (step.outcome === "added" ? 1 : 0),
        failed: cur.failed + (step.outcome === "failed" ? 1 : 0),
        summary: step.summary,
      };
      setRun(cur);
      if (step.summary.left === 0) break;
    }
    const final = { ...cur, phase: "done" as const, ended };
    setRun(final);
    const failed = final.summary?.failed.length ?? 0;
    badge(ended === "complete" && failed === 0 ? "Done" : "Needs a look");
    if (final.added > 0) router.refresh();
  }

  // A job left from an earlier visit: offer to carry on, or to retry what failed.
  const leftover = !run && job && job.month === month ? job : null;

  return (
    <section className="fetchbox" id="fetch" aria-labelledby="fetch-h">
      <h2 id="fetch-h">Fetch a month</h2>
      <p className="small">Adds a past month&apos;s strips. Each strip uses a little of your X and Anthropic credits.</p>

      {leftover && (
        <div className="result warn" role="status">
          <p>
            {labelFor(leftover.month)} isn&apos;t finished
            {leftover.left > 0 && <>: {strips(leftover.left)} still to translate</>}
            {leftover.failed.length > 0 && (
              <>
                {leftover.left > 0 ? ", and " : ": "}
                {strips(leftover.failed.length)} couldn&apos;t be translated
              </>
            )}
            .
          </p>
          <Failed list={leftover.failed} />
          {leftover.left > 0 ? (
            <button className="btn" type="button" onClick={() => go(leftover.month)}>
              Continue
            </button>
          ) : (
            <button className="btn" type="button" onClick={() => go(leftover.month, true)}>
              Try {leftover.failed.length === 1 ? "it" : `the ${leftover.failed.length}`} again
            </button>
          )}
        </div>
      )}

      {run && (
        <Progress
          run={run}
          onStop={() => (stop.current = true)}
          onRetry={(retry) => go(run.month, retry)}
          onRecheck={() => go(run.month, false, true)}
        />
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && month) go(month);
        }}
      >
        <div className="pickrow">
          <label className="small">
            Year
            <select
              value={month.slice(0, 4)}
              disabled={busy}
              onChange={(e) => pick(e.target.value, month.slice(5, 7))}
            >
              {YEARS(thisMonth).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="small">
            Month
            <select
              value={month.slice(5, 7)}
              disabled={busy}
              onChange={(e) => pick(month.slice(0, 4), e.target.value)}
            >
              {MONTHS.map((name, i) => {
                const mm = String(i + 1).padStart(2, "0");
                return (
                  <option key={mm} value={mm} disabled={`${month.slice(0, 4)}-${mm}` > thisMonth}>
                    {name}
                  </option>
                );
              })}
            </select>
          </label>
        </div>
        <button className="btn" type="submit" disabled={busy}>
          {busy ? "Fetching…" : "Fetch"}
        </button>
      </form>
    </section>
  );
}

function Failed({ list }: { list: FetchSummary["failed"] }) {
  if (list.length === 0) return null;
  return (
    <ul className="failed">
      {list.map((f, i) => (
        <li key={i}>
          <strong>{day(f.postedAt)}:</strong> {REASON[f.reason]}
        </li>
      ))}
    </ul>
  );
}

function Progress({
  run,
  onStop,
  onRetry,
  onRecheck,
}: {
  run: Run;
  onStop: () => void;
  onRetry: (retry: boolean) => void;
  onRecheck: () => void;
}) {
  const [stopping, setStopping] = useState(false);
  const [, tick] = useState(0);
  const name = labelFor(run.month);

  // Redraw every few seconds so the time left stays current.
  useEffect(() => {
    if (run.phase !== "running") return;
    const t = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, [run.phase]);
  useEffect(() => {
    if (run.phase !== "running") setStopping(false);
  }, [run.phase]);

  if (run.phase === "finding") {
    return (
      <div className="result" role="status">
        <p>Looking for {name} strips on X…</p>
        <div className="bar indeterminate" aria-hidden="true">
          <span />
        </div>
      </div>
    );
  }

  const failed = run.summary?.failed ?? [];
  if (run.phase === "running") {
    const pct = run.total ? Math.round((run.done / run.total) * 100) : 0;
    const left = run.total - run.done;
    let eta = "";
    if (run.done > 0) {
      const per = (Date.now() - run.startedAt) / run.done;
      const mins = Math.max(1, Math.round((per * left) / 60_000));
      eta = mins === 1 ? "About a minute left" : `About ${mins} minutes left`;
    }
    return (
      <div className="result">
        <p aria-live="polite">
          Translating strip {run.done + 1} of {run.total}
          {run.summary?.next && <> (posted {day(run.summary.next)})</>}
        </p>
        <div
          className="bar"
          role="progressbar"
          aria-label={`${name} strips translated`}
          aria-valuemin={0}
          aria-valuemax={run.total}
          aria-valuenow={run.done}
          aria-valuetext={`${run.done} of ${run.total}`}
        >
          <span style={{ width: `${pct}%` }} />
        </div>
        <p className="small">
          {run.added} added{run.failed > 0 && <> · {run.failed} couldn&apos;t be translated</>}
          {eta && <> · {eta}</>}
        </p>
        <p className="small">You can keep reading while this runs. Leaving the page pauses it.</p>
        <button
          className="btn quiet"
          type="button"
          disabled={stopping}
          onClick={() => {
            setStopping(true);
            onStop();
          }}
        >
          {stopping ? "Stopping after this strip…" : "Stop"}
        </button>
      </div>
    );
  }

  // Finished: say what happened, in success or warning colours.
  const s = run.summary;
  let tone: "ok" | "warn" = "ok";
  let text: string;
  let action: { label: string; retry: boolean } | null = null;
  let jump = false;
  switch (run.ended) {
    case "bad":
      tone = "warn";
      text = "Pick a month first.";
      break;
    case "future":
      tone = "warn";
      text = "That month hasn't started yet.";
      break;
    case "signedout":
      tone = "warn";
      text = "You've been signed out. Sign in again, then press Fetch to carry on.";
      break;
    case "x":
      tone = "warn";
      text = `X didn't return posts for ${name} just now. Nothing was spent on translation.`;
      action = { label: "Try again", retry: false };
      break;
    case "network":
      tone = "warn";
      text =
        run.total > 0
          ? `The connection dropped after ${run.done} of ${run.total}. Everything translated so far is saved.`
          : "The connection dropped before X answered.";
      action = { label: run.total > 0 ? "Continue" : "Try again", retry: false };
      break;
    case "stopped":
      tone = "warn";
      text = `Stopped after ${run.done} of ${run.total}. ${strips(run.total - run.done)} still to translate.`;
      action = { label: "Continue", retry: false };
      jump = run.added > 0;
      break;
    default:
      if (!s || s.found === 0) {
        tone = "warn";
        text = `X returned no strips for ${name}. It may be further back than X lets the reader reach.`;
      } else if (run.savedAt) {
        text = `All ${strips(s.found)} from ${name} are already saved, so X wasn't asked again.`;
        jump = true;
      } else if (run.total === 0 && failed.length === 0) {
        text = `All ${strips(s.found)} from ${name} were already saved.`;
        jump = true;
      } else if (failed.length > 0) {
        tone = "warn";
        text = `Added ${strips(run.added)} from ${name}. ${strips(failed.length)} couldn't be translated:`;
        action = { label: failed.length === 1 ? "Try it again" : `Try the ${failed.length} again`, retry: true };
        jump = run.added > 0;
      } else {
        text = `Added ${strips(run.added)} from ${name}. That month is complete.`;
        jump = run.added > 0 || s.found > 0;
      }
  }

  return (
    <div className={`result ${tone}`} role={tone === "warn" ? "alert" : "status"}>
      <p>
        <span className="result-icon" aria-hidden="true">
          {tone === "ok" ? "✓" : "!"}
        </span>
        {text}
      </p>
      {run.ended === "complete" && <Failed list={failed} />}
      {run.ended === "complete" && run.check?.via === "timeline" && (
        <p className="small">
          X didn&apos;t allow a full search for this app, so only roughly the last 3,200 posts can be reached.
        </p>
      )}
      {run.ended === "complete" && s?.found === 0 && run.check && (
        <p className="small">
          X returned {run.check.posts} post{run.check.posts === 1 ? "" : "s"} over {run.check.pages} page
          {run.check.pages === 1 ? "" : "s"}, {run.check.withPictures} with pictures.
          {run.check.via === "search" && run.check.notes.length > 0 && <> X also said: {run.check.notes.join("; ")}</>}
        </p>
      )}
      {run.ended === "signedout" && <a href="/signin">Sign in</a>}
      {jump && <a href={`/?year=${run.month.slice(0, 4)}#m-${run.month}`}>Go to {name}</a>}
      {run.savedAt && (
        <>
          <p className="small">Finished on {day(run.savedAt)}. Checking again reads the month from X.</p>
          <button className="btn quiet" type="button" onClick={onRecheck}>
            Check X again
          </button>
        </>
      )}
      {action && (
        <button className="btn" type="button" onClick={() => onRetry(action.retry)}>
          {action.label}
        </button>
      )}
    </div>
  );
}
