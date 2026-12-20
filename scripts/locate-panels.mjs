// Outlines the panels of strips saved before translation did, through the live reader, newest strips
// first: the reader finds and numbers the panels in the art, and Claude says which panel each saved
// line is in and whether the outlines are right. By default it outlines a small sample, to check how
// accurate the boxes are (open the reader with ?panels=show to see them) before doing the rest.
//
//   CRON_SECRET=... node scripts/locate-panels.mjs              # outline the 10 newest strips without boxes
//   CRON_SECRET=... node scripts/locate-panels.mjs --sample 5   # a different sample size
//   CRON_SECRET=... node scripts/locate-panels.mjs --check      # only show what's outlined, spend nothing
//   CRON_SECRET=... node scripts/locate-panels.mjs --redo       # outline the 10 newest strips again, boxes or not
//   CRON_SECRET=... node scripts/locate-panels.mjs --spread 20  # strips without boxes, spaced evenly from newest to oldest
//   CRON_SECRET=... node scripts/locate-panels.mjs --all        # every strip without boxes; stop any time and run again to carry on
//   CRON_SECRET=... node scripts/locate-panels.mjs --turned-down     # every strip turned down before
//   CRON_SECRET=... node scripts/locate-panels.mjs --turned-down 20  # 20 of those, spaced evenly from newest to oldest
//   CRON_SECRET=... node scripts/locate-panels.mjs --post 123,456  # just these posts, boxes or not
//   CRON_SECRET=... node scripts/locate-panels.mjs --post ids.txt  # the same, from a file of post ids
//   CRON_SECRET=... node scripts/locate-panels.mjs --retry      # outline again only the strips that failed last run
//   Add --trial to any of these to save nothing in the reader, only the debug files.
//
// Every strip outlined is written to panel-debug/<post id>.json (not in git): the boxes
// found, the panel Claude put each line in, and why they weren't kept, so a failure can be looked into without spending again.
// Set READER_URL to your reader's address as well (the lines above leave it out to stay short).
//
// Each strip is one Claude Sonnet request with the strip's pictures, and usually one more when some of
// its borders are doubtful; it's saved as soon as it's done.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

// Some apps turn two hyphens into one long dash as you type or paste.
const args = process.argv.slice(2).map((a) => a.replace(/^[\u2013\u2014]-?/, "--"));
// Anything not understood stops here: carrying on would spend money on strips nobody asked for.
const TAKES = { sample: true, spread: true, post: true, "turned-down": true, check: false, redo: false, all: false, retry: false, trial: false };
args.forEach((a, i) => {
  const name = a.startsWith("--") ? a.slice(2).split("=")[0] : null;
  const before = args[i - 1];
  const isValue = name === null && before?.startsWith("--") && !before.includes("=") && TAKES[before.slice(2)];
  if (isValue || (name !== null && name in TAKES && (TAKES[name] || !a.includes("=")))) return;
  console.error(`Didn't understand "${a}", so nothing was run. The options are listed at the top of scripts/locate-panels.mjs.`);
  process.exit(1);
});
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  const inline = args.find((a) => a.startsWith(`--${name}=`));
  return inline ? inline.split("=")[1] : i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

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
const sample = Number(value("sample", "10"));
if (!Number.isInteger(sample) || sample < 1 || sample > 50) {
  console.error("--sample takes a number from 1 to 50.");
  process.exit(1);
}

const spread = flag("spread") || args.some((a) => a.startsWith("--spread=")) ? Number(value("spread", "20")) : 0;
if (!Number.isInteger(spread) || spread < 0 || spread > 50 || (spread === 0 && args.some((a) => a.startsWith("--spread")))) {
  console.error("--spread takes a number from 1 to 50.");
  process.exit(1);
}

const all = flag("all");
const chosen = value("post", "");
const fromFile = chosen && !/^[\d,]+$/.test(chosen) && existsSync(chosen);
const posts = [...new Set((fromFile ? readFileSync(chosen, "utf8") : chosen).split(fromFile ? /[\s,]+/ : ",").filter(Boolean))];
if (args.some((a) => a === "--post" || a.startsWith("--post=")) && (!posts.length || posts.some((p) => !/^\d+$/.test(p)))) {
  console.error("--post takes post ids separated by commas, or a file of them.");
  process.exit(1);
}
const turned = args.some((a) => a === "--turned-down" || a.startsWith("--turned-down="));
const some = turned ? value("turned-down", "") : "";
const trial = flag("trial");
if (some && !some.startsWith("--") && !/^[1-9]\d*$/.test(some)) {
  console.error("--turned-down takes a number of strips, or nothing for all of them.");
  process.exit(1);
}
if ([all, posts.length, spread, turned, flag("redo"), flag("retry")].filter(Boolean).length > 1) {
  console.error("Use only one of --all, --post, --spread, --turned-down, --redo and --retry.");
  process.exit(1);
}

async function call(body) {
  const res = await fetch(`${site}/api/panels`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(310_000),
  });
  if (res.status === 401) throw new Error("The reader turned down CRON_SECRET.");
  if (res.status === 404 && body.action === "status") throw new Error("The reader has no /api/panels yet. Deploy first.");
  if (!res.ok) throw Object.assign(new Error(`The reader answered ${res.status}: ${(await res.text()).slice(0, 200)}`), { passing: res.status >= 500 || res.status === 429 });
  return res.json();
}

// Vercel Blob turns reads away for a while when there have been many in a short time, and the reader
// then answers 500. Waiting gets past it.
const WAITS = [30, 60, 120]; // seconds
async function callPatiently(body) {
  for (const wait of WAITS) {
    try {
      return await call(body);
    } catch (e) {
      if (!e.passing) throw e;
      console.log(`  ${e.message.replace(/: $/, "")}; waiting ${wait} seconds, then trying again.`);
      await new Promise((done) => setTimeout(done, wait * 1000));
    }
  }
  return call(body);
}

const day = (iso) =>
  iso ? new Date(iso).toLocaleString("en-CA", { year: "numeric", month: "short", day: "numeric" }) : "undated";

const status = await call({ action: "status" });
console.log(`\n${status.outlined} of ${status.total} strips have panel boxes; ${status.missing.length} don't yet.`);
const redo = flag("redo");
if (flag("check") || (!redo && !posts.length && status.missing.length === 0)) process.exit(0);

const DEBUG = new URL("../panel-debug/", import.meta.url);
const FAILED = new URL("last-failed.json", DEBUG);
// Strips turned down so far, so --all doesn't pay to ask about them again each time it's run.
const TURNED_DOWN = new URL("turned-down.json", DEBUG);
mkdirSync(DEBUG, { recursive: true });
const readList = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
};
const turnedDown = new Set(readList(TURNED_DOWN));

// The middle strip of each of `count` equal stretches of a list.
const spaced = (list, count) => {
  const n = Math.min(count, list.length);
  return Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]);
};

let picks;
let again = redo;
if (trial) console.log("Trial: nothing will be saved in the reader.");
if (flag("retry")) {
  picks = readList(FAILED);
  if (!picks.length) {
    console.log("No failed strips from the last run to try again.");
    process.exit(0);
  }
  again = true;
  console.log(`Outlining again the ${picks.length} strip${picks.length === 1 ? "" : "s"} that failed last run (one Sonnet request each).\n`);
} else if (posts.length) {
  picks = posts.map((postId) => ({ postId }));
  again = true;
  console.log(`Outlining ${posts.length} chosen strip${posts.length === 1 ? "" : "s"} again (one Sonnet request each at most).\n`);
} else if (turned) {
  const before = status.missing.filter((m) => turnedDown.has(m.postId));
  picks = spaced(before, Number(some) || before.length);
  console.log(`Outlining ${picks.length} of the ${before.length} strips turned down before (usually two Sonnet requests each).\n`);
} else if (all) {
  picks = status.missing.filter((m) => !turnedDown.has(m.postId));
  const skipped = status.missing.length - picks.length;
  console.log(
    `Outlining ${picks.length} of them, newest first (one Sonnet request each at most).${skipped ? ` Skipping ${skipped} turned down before.` : ""}\nPress Ctrl+C to stop; everything done so far is saved, and --all carries on from there.\n`,
  );
} else if (spread) {
  picks = spaced(status.missing, spread);
  console.log(`Outlining ${picks.length} of them, spaced evenly from newest to oldest (one Sonnet request each).\n`);
} else {
  picks = (redo ? status.newest : status.missing).slice(0, sample);
  console.log(
    redo
      ? `Outlining the ${picks.length} newest strips again, replacing any boxes they have (one Sonnet request each).\n`
      : `Outlining the ${picks.length} newest of them (one Sonnet request each).\n`,
  );
}
const failed = [];
let ok = 0;
let input = 0;
let output = 0;
let errors = 0; // in a row
writeFileSync(new URL("last-run.json", DEBUG), JSON.stringify(picks, null, 2));
const width = String(picks.length).length;
for (const [i, pick] of picks.entries()) {
  try {
    // Once waiting hasn't helped, the next strips are tried without it, so a real fault stops the run soon.
    const r = await (errors ? call : callPatiently)({ action: "locate", postId: pick.postId, redo: again, trial });
    if (!r.already) writeFileSync(new URL(`${pick.postId}.json`, DEBUG), JSON.stringify(r, null, 2));
    errors = 0;
    pick.postedAt ??= r.postedAt;
    if (!r.ok && !r.already) failed.push(pick);
    // Turned down for what's in the art, not because something got in the way.
    if (trial) {
      // What a trial finds isn't in the reader, so the list stays as it was.
    } else if (r.ok) turnedDown.delete(pick.postId);
    else if (!r.changed && !/^couldn't read/.test(r.problem)) turnedDown.add(pick.postId);
    writeFileSync(TURNED_DOWN, JSON.stringify([...turnedDown]));
    input += r.usage?.input ?? 0;
    output += r.usage?.output ?? 0;
    if (r.ok) ok++;
    console.log(`  ${String(i + 1).padStart(width)}/${picks.length}  ${day(pick.postedAt).padEnd(13)} ${r.already ? "skipped: already outlined" : r.ok ? `outlined ${r.panels} panels` : `not saved: ${r.problem}`}`);
  } catch (e) {
    console.log(`  ${String(i + 1).padStart(width)}/${picks.length}  ${day(pick.postedAt).padEnd(13)} error: ${e.message}`);
    failed.push(pick);
    errors++;
  }
  writeFileSync(FAILED, JSON.stringify(failed, null, 2));
  if (errors === 5) {
    console.log("\nStopped: five errors in a row. Check the reader (and your Claude credits), then run this again.");
    break;
  }
}
console.log(`\n${ok} of ${picks.length} outlined. Tokens used: ${input.toLocaleString()} in, ${output.toLocaleString()} out.`);
if (!trial) console.log(`See them on the reader with ?panels=show, for example ${site}/?panels=show`);
console.log(`Details for each strip are in panel-debug/.${failed.length ? " --retry outlines the failed ones again." : ""}`);
