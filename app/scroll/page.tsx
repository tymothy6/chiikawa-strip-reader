// One long scroll: every saved strip from a month (or a whole year), oldest first, with a date timeline.
// The art still loads straight from X's image server; only the saved translations come from here.
import Link from "next/link";
import { loadState } from "@/lib/store";
import { ThemeSwitch } from "../controls";
import { SpeechSpeed } from "../speech";
import { TZ, dayKey } from "../parts";
import { ScrollView, type Item } from "./view";

export const dynamic = "force-dynamic";

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat("en-CA", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, i, 15))),
);
const dayFmt = new Intl.DateTimeFormat("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: TZ });

type Query = { year?: string; month?: string; panels?: string };

export default async function ScrollPage({ searchParams }: { searchParams: Promise<Query> }) {
  const [{ comics }, q] = await Promise.all([loadState(), searchParams]);
  const dated = comics.filter((c) => c.postedAt);
  const keys = new Set(dated.map((c) => dayKey(c.postedAt).slice(0, 7))); // months with strips
  const years = [...new Set([...keys].map((k) => k.slice(0, 4)))].sort().reverse();
  const newest = [...keys].sort().pop();

  // ?year=2026&month=11 is one month; ?year=2026 alone is the whole year. With neither, the newest month.
  const year = q.year && /^\d{4}$/.test(q.year) ? q.year : (newest?.slice(0, 4) ?? "");
  const month = q.month && /^(0[1-9]|1[0-2])$/.test(q.month) ? q.month : !q.year ? newest?.slice(5, 7) : undefined;
  const prefix = month ? `${year}-${month}` : year;
  const title = month ? `${MONTHS[Number(month) - 1]} ${year}` : year;

  // The arrows step to the nearest month (or, for a whole year, the nearest year) that has strips.
  const months = [...keys].sort();
  const stops = month ? months : [...years].reverse();
  const before = stops.filter((k) => k < prefix).pop();
  const after = stops.find((k) => k > prefix);
  const name = (k: string) => (k.length > 4 ? `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : k);
  // The debug view (?panels=show) carries over to other months and back to the reader.
  const debug = q.panels === "show" ? "&panels=show" : "";
  const href = (k: string) => (k.length > 4 ? `/scroll?year=${k.slice(0, 4)}&month=${k.slice(5, 7)}` : `/scroll?year=${k}`) + debug;
  const unit = month ? "month" : "year";
  // On the button: the short month name, with its year only when that differs from the one shown.
  const short = (k: string) =>
    k.length > 4 ? `${MONTHS[Number(k.slice(5, 7)) - 1].slice(0, 3)}${k.slice(0, 4) === year ? "" : ` ${k.slice(0, 4)}`}` : k;

  const items: Item[] = dated
    .filter((c) => dayKey(c.postedAt).startsWith(prefix))
    .sort((a, b) => (BigInt(a.postId) > BigInt(b.postId) ? 1 : -1))
    .map((c) => {
      const day = dayKey(c.postedAt);
      return {
        id: c.postId,
        url: c.url,
        day,
        dayLabel: dayFmt.format(new Date(c.postedAt)),
        monthLabel: MONTHS[Number(day.slice(5, 7)) - 1],
        images: c.images ?? [],
        panels: c.panels,
        note: c.note,
      };
    });

  return (
    <>
      <header className="svhead">
        <div className="wrap">
          <div className="svhead-row">
            <Link href={`/?year=${year}${debug}`} className="small">
              ← Back to the reader
            </Link>
            <div className="toprow">
              <SpeechSpeed />
              <ThemeSwitch />
            </div>
          </div>
          <div className="svhead-row svhead-pick">
            <h1 className="svtitle">
              {title || "No strips yet"} <span className="small">({items.length} strips)</span>
            </h1>
            <form className="svpick" action="/scroll">
              {debug && <input type="hidden" name="panels" value="show" />}
              <label className="small">
                Year
                <select name="year" defaultValue={year}>
                  {(years.length ? years : [year]).map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </label>
              <label className="small">
                Month
                <select name="month" defaultValue={month ?? ""}>
                  <option value="">Whole year</option>
                  {MONTHS.map((name, i) => (
                    <option key={name} value={String(i + 1).padStart(2, "0")}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn" type="submit">
                Show
              </button>
              <div className="svmonthstep">
                {before ? (
                  <Link className="monthbtn" href={href(before)} aria-label={`Previous ${unit}: ${name(before)}`}>
                    <span aria-hidden="true">‹</span> {short(before)}
                  </Link>
                ) : (
                  <span className="monthbtn" aria-disabled="true">
                    <span aria-hidden="true">‹</span> Earlier
                  </span>
                )}
                {after ? (
                  <Link className="monthbtn" href={href(after)} aria-label={`Next ${unit}: ${name(after)}`}>
                    {short(after)} <span aria-hidden="true">›</span>
                  </Link>
                ) : (
                  <span className="monthbtn" aria-disabled="true">
                    Later <span aria-hidden="true">›</span>
                  </span>
                )}
              </div>
            </form>
          </div>
        </div>
      </header>
      {items.length === 0 ? (
        <main className="wrap">
          <p className="empty">No saved strips for {title || "this time"}. Fetch the month from the reader first.</p>
        </main>
      ) : (
        <ScrollView key={prefix} items={items} wholeYear={!month} outlines={q.panels === "show"} />
      )}
    </>
  );
}
