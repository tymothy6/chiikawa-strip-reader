// Pieces shared by the reader page and the scroll page.
import type { Line, Panel } from "@/lib/translate";
import { KANA_RUN, toRomaji } from "@/lib/romaji";
import { TZ } from "@/lib/timezone";
import { SayLine } from "./speech";

export { TZ };

// The calendar day (in the reader's time zone) a strip was posted, as YYYY-MM-DD ("undated" when X gave no time).
export function dayKey(postedAt: string): string {
  if (!postedAt) return "undated";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: TZ })
      .formatToParts(new Date(postedAt))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// What the voiceover says for a line: the Japanese with each kanji word swapped for its saved
// hiragana reading, so the voice doesn't guess the reading.
export const spoken = (line: Line) => (line.ruby ? line.ruby.map((s) => s.reading || s.text).join("") : line.ja);

// The Japanese line, with hiragana over kanji where readings are saved. Hovering a run of kana,
// or a word with a reading, shows it in romaji.
export function Japanese({ line }: { line: Line }) {
  if (!line.ruby) return <>{withRomaji(line.ja)}</>;
  return (
    <>
      {line.ruby.map((s, i) =>
        s.reading ? (
          <span key={i} className="ro" data-romaji={toRomaji(s.reading)}>
            <ruby>
              {s.text}
              <rp>(</rp>
              <rt>{s.reading}</rt>
              <rp>)</rp>
            </ruby>
          </span>
        ) : (
          <span key={i}>{withRomaji(s.text)}</span>
        ),
      )}
    </>
  );
}

// Text with each run of hiragana or katakana wrapped so hovering it shows the romaji.
function withRomaji(text: string) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(KANA_RUN)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      <span key={m.index} className="ro" data-romaji={toRomaji(m[0])}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// Debug view (?panels=show): each saved panel box drawn on its picture, numbered, to judge how well
// the boxes fit the art. Sits inside the picture's wrapper (.shot), which it fills.
export function PanelOutlines({ panels, image }: { panels: Panel[]; image: number }) {
  return (
    <>
      {panels.map((p) =>
        p.box && p.box.image === image ? (
          <span
            key={p.panel}
            className="pbox"
            aria-hidden="true"
            style={{ left: `${p.box.x * 100}%`, top: `${p.box.y * 100}%`, width: `${p.box.w * 100}%`, height: `${p.box.h * 100}%` }}
          >
            <span>{p.panel}</span>
          </span>
        ) : null,
      )}
    </>
  );
}

// A button over each panel on a picture, sitting inside the picture's wrapper (.shot). links.tsx ties
// them to the panels' lines.
export function PanelButtons({ panels, image }: { panels: Panel[]; image: number }) {
  return (
    <>
      {panels.map((p) =>
        p.box && p.box.image === image ? (
          <button
            key={p.panel}
            type="button"
            className="hot"
            data-panel={p.panel}
            data-silent={p.lines.length ? undefined : ""}
            aria-label={p.lines.length ? `Panel ${p.panel}: show its lines` : `Panel ${p.panel}: no words`}
            style={{ left: `${p.box.x * 100}%`, top: `${p.box.y * 100}%`, width: `${p.box.w * 100}%`, height: `${p.box.h * 100}%` }}
          />
        ) : null,
      )}
    </>
  );
}

// A strip's lines, panel by panel. Headings of panels with a box show the panel on the art.
export function PanelLines({ panels, pictures }: { panels: Panel[]; pictures: number }) {
  return (
    <>
      {panels
        .filter((p) => p.lines.length > 0)
        .map((p) => (
          <section key={p.panel} className="pnl" data-panel={p.panel}>
            <b>
              {p.box && p.box.image < pictures ? (
                <button type="button" className="toart" title="Show on the art" aria-label={`Panel ${p.panel}: show it on the art`}>
                  Panel {p.panel}
                </button>
              ) : (
                <>Panel {p.panel}</>
              )}
            </b>
            {p.lines.map((l, i) => (
              <div key={i} className="line" data-say={spoken(l)}>
                <span className="who">
                  {l.speaker} <SayLine />
                </span>
                <span className="en">{l.en}</span>
                <span className="ja" lang="ja">
                  <Japanese line={l} />
                </span>
              </div>
            ))}
          </section>
        ))}
    </>
  );
}
