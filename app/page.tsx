// Private reader: each strip's image loads straight from X's image server, with the translation beside it.
import { loadState } from "@/lib/store";
import { PanelButtons, PanelLines, PanelOutlines, TZ, dayKey } from "./parts";
import { PlayStrip, SpeechSpeed } from "./speech";
import { BackToTop, Embed, ReadingsToggle, RomajiToggle, Search, SideDrawer, ThemeSwitch, YearMenu } from "./controls";
import { saveCorrection } from "./actions";
import { MonthFetcher } from "./fetcher";
import { summarize } from "@/lib/backfill";
import type { Comic } from "@/lib/store";
import { auth, signOut } from "@/auth";
import type { ReactNode } from "react";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // "Fetch a month" runs here

const dateFmt = new Intl.DateTimeFormat("en-CA", { dateStyle: "long", timeZone: TZ });
const monthFmt = new Intl.DateTimeFormat("en-CA", { month: "long", year: "numeric", timeZone: TZ });
const dayFmt = new Intl.DateTimeFormat("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: TZ });

type Day = { key: string; label: string; ids: string[] };
type Month = { key: string; label: string; days: Day[]; count: number };

// Newest month first, newest day first within each month.
function groupByDate(comics: { postId: string; postedAt: string }[]): Month[] {
  const months: Month[] = [];
  for (const c of comics) {
    const key = dayKey(c.postedAt);
    const mKey = key === "undated" ? "undated" : key.slice(0, 7);
    let m = months.find((x) => x.key === mKey);
    if (!m) {
      m = { key: mKey, label: mKey === "undated" ? "No date" : monthFmt.format(new Date(c.postedAt)), days: [], count: 0 };
      months.push(m);
    }
    let d = m.days.find((x) => x.key === key);
    if (!d) {
      d = { key, label: key === "undated" ? "No date" : dayFmt.format(new Date(c.postedAt)), ids: [] };
      m.days.push(d);
    }
    d.ids.push(c.postId);
    m.count++;
  }
  return months;
}

// The year a strip was posted in the reader's time zone, or "undated".
const yearOf = (postedAt: string) => {
  const key = dayKey(postedAt);
  return key === "undated" ? key : key.slice(0, 4);
};
// "December" from "2026-12": the sidebar already shows the year.
const monthOnly = (key: string) =>
  new Intl.DateTimeFormat("en-CA", { month: "long", timeZone: "UTC" }).format(new Date(`${key}-15T12:00:00Z`));
const yearLabel = (y: string) => (y === "undated" ? "No date" : y);

// One link per year that has strips, newest first. Each opens that year's strips; the chosen one is marked.
function YearTabs({ years, current, label }: { years: { year: string; count: number }[]; current: string; label: string }) {
  if (years.length < 2) return null;
  return (
    <nav className="yeartabs" aria-label={label}>
      {years.map((y) => (
        <a
          key={y.year}
          href={`/?year=${y.year}`}
          aria-current={y.year === current ? "page" : undefined}
          title={`${y.count} strip${y.count === 1 ? "" : "s"}`}
        >
          {yearLabel(y.year)}
        </a>
      ))}
    </nav>
  );
}

// Month and day links that jump to the strips. The heading stays put; only the newest month starts open.
function DateNav({ months, tabs }: { months: Month[]; tabs: ReactNode }) {
  if (months.length === 0) return null;
  return (
    <nav className="datenav" aria-labelledby="datenav-h">
      <div className="datenav-head">
        <h2 id="datenav-h">Browse by date</h2>
        {tabs}
      </div>
      <ul>
        {months.map((m, i) => (
          <li key={m.key}>
            <details open={i === 0}>
              <summary>
                {m.key === "undated" ? m.label : monthOnly(m.key)} <span className="small">({m.count})</span>
              </summary>
              <ul>
                {m.days.map((d) => (
                  <li key={d.key}>
                    <a href={`#d-${d.key}`}>{d.label}</a>
                    {d.ids.length > 1 && <span className="small"> ({d.ids.length})</span>}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
    </nav>
  );
}

type Query = { saved?: string; year?: string; panels?: string };

// The strip's pictures at full height, loaded from X's image server. Each opens X's own photo viewer.
function Shots({ comic, outlines }: { comic: Comic; outlines: boolean }) {
  const images = comic.images ?? [];
  return (
    <div className="shots">
      {images.map((src, i) => {
        const picture = (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`${src}${src.includes("?") ? "&" : "?"}name=large`}
              alt={images.length > 1 ? `Strip, picture ${i + 1} of ${images.length}` : "Strip"}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
            />
            {outlines && <PanelOutlines panels={comic.panels} image={i} />}
          </>
        );
        // With its panels known, tapping the art picks a panel; without, it opens the post.
        return comic.panels.some((p) => p.box?.image === i) ? (
          <span key={src} className="shot">
            {picture}
            <PanelButtons panels={comic.panels} image={i} />
          </span>
        ) : (
          <a key={src} className="shot" href={`${comic.url}/photo/${i + 1}`} target="_blank" rel="noopener noreferrer">
            {picture}
          </a>
        );
      })}
    </div>
  );
}

// Names offered when correcting a speaker; names already used in saved strips are added too.
const NAMES = ["Chiikawa", "Hachiware", "Usagi", "Momonga", "Kurimanju", "Rakko", "Shisa", "Narrator", "Sound effect"];

// A fold-out form to fix the text of one strip by hand.
function Correct({ comic }: { comic: Comic }) {
  return (
    <details className="fix" id={`e-${comic.postId}`}>
      <summary>Correct this strip</summary>
      <form action={saveCorrection}>
        <input type="hidden" name="postId" value={comic.postId} />
        {comic.panels.map((p, pi) => p.lines.length > 0 && (
          <fieldset key={pi}>
            <legend>Panel {p.panel}</legend>
            {p.lines.map((l, li) => {
              const key = `${pi}-${li}`;
              return (
                <div key={li} className="fixline">
                  <label>
                    Speaker
                    <input name={`speaker-${key}`} defaultValue={l.speaker} list="speakers" autoComplete="off" />
                  </label>
                  <label>
                    English
                    <textarea name={`en-${key}`} defaultValue={l.en} rows={2} />
                  </label>
                  <label>
                    Japanese
                    <textarea name={`ja-${key}`} defaultValue={l.ja} rows={2} lang="ja" />
                  </label>
                  <label className="small remove">
                    <input type="checkbox" name={`remove-${key}`} /> Remove this line
                  </label>
                </div>
              );
            })}
          </fieldset>
        ))}
        <label>
          Note
          <textarea name="note" defaultValue={comic.note} rows={2} />
        </label>
        <button className="btn" type="submit">
          Save corrections
        </button>
      </form>
    </details>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const [{ comics, backfill }, session, q] = await Promise.all([loadState(), auth(), searchParams]);
  const thisMonth = dayKey(new Date().toISOString()).slice(0, 7);
  const all = [...comics].sort((a, b) => (BigInt(b.postId) > BigInt(a.postId) ? 1 : -1));
  // Years with strips, newest first ("No date" last). The page shows one year at a time.
  const counts = new Map<string, number>();
  for (const c of all) counts.set(yearOf(c.postedAt), (counts.get(yearOf(c.postedAt)) ?? 0) + 1);
  const years = [...counts].map(([year, count]) => ({ year, count })).sort((a, b) => (a.year === "undated" ? 1 : b.year === "undated" ? -1 : a.year < b.year ? 1 : -1));
  const year = q.year && counts.has(q.year) ? q.year : (years[0]?.year ?? thisMonth.slice(0, 4));
  const sorted = all.filter((c) => yearOf(c.postedAt) === year);
  const months = groupByDate(sorted);
  const firstOfDay = new Set(months.flatMap((m) => m.days.map((d) => d.ids[0])));
  const firstOfMonth = new Map(months.map((m) => [m.days[0].ids[0], m]));
  const speakers = [...new Set([...NAMES, ...comics.flatMap((c) => c.panels.flatMap((p) => p.lines.map((l) => l.speaker)))])]
    .filter((s) => s && s !== "?")
    .sort();

  return (
    <>
      <header>
        <div className="wrap">
          <div>
            <h1 id="top" tabIndex={-1}>
              Chiikawa reader
            </h1>
            <p>
              New strips from @ngnchiikawa arrive each morning with an English translation. The art loads straight
              from X; only the words are kept here.
            </p>
          </div>
          <div className="controls">
            <div className="toprow">
              <ThemeSwitch />
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/signin" });
              }}
            >
              <button className="link small" type="submit">
                Sign out{session?.user?.name ? ` (${session.user.name})` : ""}
              </button>
            </form>
            </div>
            <div className="toggles">
              <ReadingsToggle />
              <RomajiToggle />
              <SpeechSpeed />
            </div>
          </div>
        </div>
      </header>

      <div className="wrap layout">
      <SideDrawer>
        <DateNav months={months} tabs={
            years.length > 1 ? (
              <YearMenu years={years.map((y) => ({ ...y, label: yearLabel(y.year) }))} current={year} />
            ) : null
          } />
        <MonthFetcher job={backfill ? summarize(backfill) : null} thisMonth={thisMonth} />
      </SideDrawer>
      <main>
        <div className="listhead">
          <h2>
            {years.length > 1 ? `${yearLabel(year)} strips` : "Translated strips"}{" "}
            <span className="small">({sorted.length})</span>
          </h2>
          <div className="listtools">
            {sorted.length > 0 && (
              <a className="small" href={`/scroll?year=${year}${q.panels === "show" ? "&panels=show" : ""}`}>
                Read {yearLabel(year)} as one scroll
              </a>
            )}
            <Search />
          </div>
        </div>
        <YearTabs years={years} current={year} label="Year" />
        {sorted.length === 0 && <p className="empty">No strips yet. They appear after the next daily run.</p>}
        {sorted.map((c) => {
          const text = c.panels
            .flatMap((p) =>
              p.lines.map((l) => `${l.speaker} ${l.en} ${l.ja} ${(l.ruby ?? []).map((r) => r.reading).join(" ")}`),
            )
            .concat(c.note)
            .join(" ")
            .toLowerCase();
          const month = firstOfMonth.get(c.postId);
          const day = dayKey(c.postedAt);
          return (
            <div key={c.postId}>
            {month && (
              <h2 className="month" id={`m-${month.key}`}>
                {month.label}
                {month.key !== "undated" && (
                  <a className="small" href={`/scroll?year=${month.key.slice(0, 4)}&month=${month.key.slice(5, 7)}${q.panels === "show" ? "&panels=show" : ""}`}>
                    Read as one scroll
                  </a>
                )}
              </h2>
            )}
            <article
              className="card"
              data-strip
              id={firstOfDay.has(c.postId) ? `d-${day}` : `s-${c.postId}`}
              data-search={text}
            >
              <h3>
                {c.postedAt ? dateFmt.format(new Date(c.postedAt)) : "Strip"}
                {!c.images?.length && (
                  <a href={`${c.url}/photo/1`} target="_blank" rel="noopener noreferrer">
                    See the whole strip
                  </a>
                )}
                <a href={c.url} target="_blank" rel="noopener noreferrer">
                  Open on X
                </a>
                {c.editedAt && <span className="small">Corrected by you</span>}
                <PlayStrip />
              </h3>
              <div className="strip">
                {c.images?.length ? <Shots comic={c} outlines={q.panels === "show"} /> : <Embed url={c.url} />}
                <div>
                  <PanelLines panels={c.panels} pictures={c.images?.length ?? 0} />
                  {c.note && <p className="note">{c.note}</p>}
                  {q.saved === c.postId && (
                    <p className="status" role="status">
                      Your corrections are saved.
                    </p>
                  )}
                  <Correct comic={c} />
                </div>
              </div>
            </article>
            </div>
          );
        })}
        <datalist id="speakers">
          {speakers.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </main>
      </div>

      <BackToTop />

      <footer>
        <div className="wrap">
          Comics by Nagano. The images load from X&apos;s own servers and link back to each post; only a private
          translation of the dialogue is kept, for personal reading.
        </div>
      </footer>
    </>
  );
}
