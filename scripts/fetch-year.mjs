// Fetches and translates every strip from one year, through the live reader, month by month.
// It checks what's already saved first and asks before spending anything.
// Strips it fetches are translated with Claude Sonnet; the daily run and the reader stay on Opus.
//
//   CRON_SECRET=... node scripts/fetch-year.mjs                 # this year, asks before fetching
//   CRON_SECRET=... node scripts/fetch-year.mjs 2025            # any year (or --year 2025)
//   CRON_SECRET=... node scripts/fetch-year.mjs --check         # only show the check, spend nothing
//   CRON_SECRET=... node scripts/fetch-year.mjs --yes           # skip the question
// Set READER_URL to your reader's address as well (the lines above leave it out to stay short).
//
// Safe to stop with Ctrl+C: each strip is saved as soon as it's translated, and running the script
// again carries on where it stopped. Finished months are skipped without asking X.
import { createInterface } from "node:readline/promises";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

// The year can be given as `2025`, `--year 2025` or `--year=2025`; it defaults to this year.
const thisYear = new Date().getFullYear();
const yearArg =
  args.find((a) => a.startsWith("--year="))?.slice(7) ?? value("year", undefined) ?? args.find((a) => /^\d+$/.test(a));
const year = yearArg === undefined ? thisYear : Number(yearArg);
const site = (process.env.READER_URL ?? "").replace(/\/+$/, "");
if (!/^https?:\/\//.test(site)) {
  console.error("Set READER_URL to your reader's address, such as https://your-reader.vercel.app, then run this again.");
  process.exit(1);
}
const secret = process.env.CRON_SECRET;
if (!secret) {
  console.error("Set CRON_SECRET to the value of CRON_SECRET in your Vercel project, then run this again.");
  process.exit(1);
}
if (!/^\d{4}$/.test(String(year)) || year < 2006) {
  console.error(`"${yearArg}" isn't a year the script can fetch. Give a four-digit year, like 2025.`);
  process.exit(1);
}
if (year > thisYear) {
  console.log(`${year} hasn't started yet, so there's nothing to fetch.`);
  process.exit(0);
}

const monthName = (m) =>
  new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 15)).toLocaleString("en-CA", { month: "long", timeZone: "UTC" });
const day = (iso) =>
  iso ? new Date(iso).toLocaleString("en-CA", { month: "short", day: "numeric" }) : "";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function call(body, tries = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${site}/api/backfill`, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(310_000),
      });
      if (res.status === 401) throw Object.assign(new Error("The reader turned down CRON_SECRET."), { fatal: true });
      if (!res.ok) throw new Error(`The reader answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return await res.json();
    } catch (e) {
      if (e.fatal || attempt >= tries) throw e;
      console.log(`  Connection problem (${e.message}); trying again in 10 seconds.`);
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
}

// 1. The check: what's saved for each month, from the reader's storage only.
const status = await call({ action: "status", year });
if (!Array.isArray(status)) {
  console.error("The reader couldn't check that year.");
  process.exit(1);
}
console.log(`\nWhat's saved for ${year}:\n`);
for (const m of status) {
  const what = m.future
    ? "not yet"
    : m.finished
      ? "finished, will skip"
      : m.unfinishedJob
        ? "stopped partway, will carry on"
        : "will check X";
  console.log(`  ${monthName(m.month).padEnd(10)} ${String(m.saved).padStart(4)} saved   ${what}`);
}
const months = status.filter((m) => !m.future && !m.finished).map((m) => m.month);
const saved = status.reduce((n, m) => n + m.saved, 0);
console.log(`\n${plural(saved, "strip")} saved so far. ${plural(months.length, "month")} to fetch.`);
if (months.length === 0) process.exit(0);
console.log("Each strip X returns costs $0.005 to read; each new one costs about 2 to 3 cents to translate.");
if (flag("check")) process.exit(0);

if (!flag("yes")) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`\nFetch ${plural(months.length, "month")} now? (y/N) `);
  rl.close();
  if (!/^y(es)?$/i.test(answer.trim())) {
    console.log("Nothing fetched.");
    process.exit(0);
  }
}

// 2. Each month in turn: find its strips on X, then translate the new ones one at a time.
const report = [];
async function translateAll(month, total) {
  let done = 0;
  let added = 0;
  let failed = 0;
  let summary = null;
  while (true) {
    const step = await call({ action: "next", month });
    if (step.outcome === "nojob" || step.outcome === "done") break;
    done++;
    if (step.outcome === "added") added++;
    if (step.outcome === "failed") failed++;
    summary = step.summary;
    const mark = step.outcome === "added" ? "added" : step.outcome === "failed" ? "FAILED" : "already saved";
    console.log(`  ${String(done).padStart(3)}/${total}  ${day(step.postedAt).padEnd(7)} ${mark}`);
    if (step.summary.left === 0) break;
  }
  return { added, failed, summary };
}

for (const [i, month] of months.entries()) {
  console.log(`\n${monthName(month)} (${i + 1} of ${months.length})`);
  const start = await call({ action: "start", month });
  if (start.error) {
    const why = { x: "X didn't answer", future: "hasn't started", bad: "isn't a month" }[start.error] ?? start.error;
    console.log(`  Skipped: ${why}.`);
    report.push({ month, note: `skipped, ${why}` });
    continue;
  }
  if (start.check?.via === "timeline") console.log("  X refused full search, so only recent posts can be reached.");
  if (start.savedAt) {
    report.push({ month, note: `all ${start.found} already saved` });
    console.log(`  All ${start.found} already saved.`);
    continue;
  }
  console.log(`  Found ${plural(start.found, "strip")}; ${start.left} to translate.`);
  let { added, failed, summary } = await translateAll(month, start.left);
  // One more try for strips that failed, before moving on (the next month replaces this one's list).
  if ((summary?.failed.length ?? 0) > 0) {
    console.log(`  Trying the ${plural(summary.failed.length, "failed strip")} once more.`);
    const again = await call({ action: "retry", month });
    if (again) {
      const r = await translateAll(month, again.left);
      added += r.added;
      summary = r.summary ?? summary;
    }
  }
  const stillFailed = summary?.failed ?? [];
  report.push({
    month,
    note:
      `${added} added` +
      (start.found - start.left > 0 ? `, ${start.found - start.left} already saved` : "") +
      (stillFailed.length ? `, ${stillFailed.length} failed (${stillFailed.map((f) => day(f.postedAt)).join(", ")})` : ""),
    failed: stillFailed.length,
  });
}

// 3. What happened.
console.log(`\nDone with ${year}:\n`);
for (const r of report) console.log(`  ${monthName(r.month).padEnd(10)} ${r.note}`);
const failedMonths = report.filter((r) => r.failed > 0);
if (failedMonths.length) {
  console.log(
    `\nSome strips still failed. Fetch ${failedMonths.map((r) => monthName(r.month)).join(", ")} again in the reader, or run this script again.`,
  );
}
