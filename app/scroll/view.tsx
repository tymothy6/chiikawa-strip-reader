"use client";
// The long scroll itself: strips stitched end to end, read top to bottom, or side by side either way,
// with a timeline of days that shows where you are and jumps to any day.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Panel } from "@/lib/translate";
import { PanelButtons, PanelLines, PanelOutlines } from "../parts";
import { PlayStrip } from "../speech";

export type Item = {
  id: string;
  url: string;
  day: string;
  dayLabel: string;
  monthLabel: string;
  images: string[];
  panels: Panel[];
  note?: string;
};
type Mode = "vertical" | "horizontal";
type Dir = "ltr" | "rtl";
type Sheet = "closed" | "half" | "full"; // how far the phone's text drawer is pulled up

const PHONE = "(max-width: 900px)"; // the same width the styles switch at

const large = (src: string) => `${src}${src.includes("?") ? "&" : "?"}name=large`;
const smooth = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

// A small line icon for the layout and direction tabs; the tab's words stay for screen readers on phones.
function TabIcon({ d }: { d: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function ScrollView({ items, wholeYear, outlines = false }: { items: Item[]; wholeYear: boolean; outlines?: boolean }) {
  const [mode, setMode] = useState<Mode>("vertical");
  // Which way the side-by-side row runs; right to left puts the first strip at the right, like a manga.
  const [dir, setDir] = useState<Dir>("ltr");
  const rtl = mode === "horizontal" && dir === "rtl";
  // The layout as last drawn, for jumps queued before a re-render (switching layout or direction).
  const layout = useRef({ mode, rtl });
  useLayoutEffect(() => {
    layout.current = { mode, rtl };
  });
  const [active, setActive] = useState(0);
  const [down, setDown] = useState(false); // scrolled far enough down the page to offer the way back
  // Phones, side by side: the text sits in a drawer, and the header, tabs and timeline stay hidden
  // until asked for. Wider screens ignore both.
  const [sheet, setSheet] = useState<Sheet>("half");
  const [menu, setMenu] = useState(false);
  const dragged = useRef(false); // the last press on the drawer's bar was a drag, so its click isn't a tap
  const endDrag = useRef<(() => void) | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const strips = useRef<(HTMLElement | null)[]>([]);
  const ticks = useRef<(HTMLButtonElement | null)[]>([]);
  const activeRef = useRef(0);

  // Days in order, each pointing at its first strip.
  const days = items.reduce<{ day: string; label: string; month: string; first: number; count: number }[]>((acc, it, i) => {
    const last = acc[acc.length - 1];
    if (last?.day === it.day) last.count++;
    else acc.push({ day: it.day, label: it.dayLabel, month: it.monthLabel, first: i, count: 1 });
    return acc;
  }, []);
  let activeDay = 0;
  days.forEach((d, i) => {
    if (d.first <= active) activeDay = i;
  });

  useEffect(() => {
    const saved = localStorage.getItem("scrollMode");
    if (saved === "horizontal" || saved === "vertical") setMode(saved);
    if (localStorage.getItem("scrollDir") === "rtl") setDir("rtl");
    if (localStorage.getItem("scrollText") === "closed") setSheet("closed");
  }, []);

  // Which strip is being read: the last one whose start has passed the reading line.
  const measure = useCallback(() => {
    const box = scroller.current;
    // On phones a strip fills the screen, so it's current once it's past halfway in.
    const line = matchMedia(PHONE).matches ? (box?.clientWidth ?? 0) / 2 : 60;
    let found = 0;
    strips.current.forEach((el, i) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      const b = box?.getBoundingClientRect();
      // Distance from where reading starts: the top, the left edge, or the right edge for right to left.
      const start = mode === "horizontal" ? (rtl ? (b?.right ?? 0) - r.right : r.left - (b?.left ?? 0)) : r.top;
      if (start <= (mode === "horizontal" ? line : 140)) found = i;
    });
    activeRef.current = found;
    setActive(found);
  }, [mode, rtl]);

  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const target: HTMLElement | Window = mode === "horizontal" && scroller.current ? scroller.current : window;
    target.addEventListener("scroll", onScroll, { passive: true });
    measure();
    return () => {
      target.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [mode, measure]);

  useEffect(() => {
    const onScroll = () => setDown(window.scrollY > 600);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Back to the start: the top of the page, and in the side-by-side row the first strip too.
  function toStart() {
    const behavior = smooth();
    if (layout.current.mode === "horizontal") jump(0, behavior);
    window.scrollTo({ top: 0, behavior });
    // The button goes away once there, so leave keyboard focus on the first day of the timeline.
    ticks.current[0]?.focus({ preventScroll: true });
  }
  const showStart = down || (mode === "horizontal" && active > 0);

  // Heights the layout needs as CSS variables: the bar (the timeline sticks under it, and it grows
  // as it wraps on narrow screens) and the timeline (side by side, a strip fills the height left
  // below both); and the last strip's width, so the row ends with room to bring it to the edge.
  useEffect(() => {
    const el = bar.current;
    const nav = rail.current;
    const box = scroller.current;
    if (!el || !nav || !box) return;
    const set = () => {
      const s = root.current?.style;
      if (!s) return;
      s.setProperty("--svbar", `${el.offsetHeight}px`);
      s.setProperty("--svrail", `${nav.offsetHeight}px`);
      const last = strips.current[strips.current.length - 1];
      if (last) s.setProperty("--svlast", `${last.offsetWidth}px`);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    ro.observe(nav);
    const last = strips.current[strips.current.length - 1];
    if (last) ro.observe(last);
    return () => ro.disconnect();
  }, [mode]);

  // Keep the timeline's current day in sight, centred in a sideways row, moving only the timeline
  // itself (scrollIntoView would also move the page or the strips).
  useEffect(() => {
    const nav = rail.current;
    const tick = ticks.current[activeDay];
    if (!nav || !tick) return;
    const n = nav.getBoundingClientRect();
    const t = tick.getBoundingClientRect();
    if (nav.scrollWidth > nav.clientWidth) {
      nav.scrollTo({ left: nav.scrollLeft + t.left - n.left - (n.width - t.width) / 2, behavior: smooth() });
    } else if (nav.scrollHeight > nav.clientHeight && (t.top < n.top || t.bottom > n.bottom)) {
      nav.scrollTo({ top: nav.scrollTop + t.top - n.top - (n.height - t.height) / 2, behavior: smooth() });
    }
  }, [activeDay, mode, dir, menu]);

  function jump(i: number, behavior: ScrollBehavior = smooth()) {
    const el = strips.current[Math.max(0, Math.min(items.length - 1, i))];
    if (!el) return;
    const { mode, rtl } = layout.current;
    const box = scroller.current;
    if (mode === "horizontal" && box) {
      // Line the strip's leading edge up with the row's, whichever way the row runs.
      const r = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(box).scrollPaddingInlineStart) || 0;
      const delta = rtl ? r.right - (b.right - pad) : r.left - (b.left + pad);
      box.scrollTo({ left: box.scrollLeft + delta, behavior });
      // Strips are sized to the screen below the bars, so scroll the page header out of the way too.
      const top = root.current?.getBoundingClientRect().top ?? 0;
      if (top > 0) window.scrollBy({ top, behavior });
    } else {
      el.scrollIntoView({ block: "start", behavior });
    }
  }

  function pull(next: Sheet) {
    setSheet(next);
    localStorage.setItem("scrollText", next === "closed" ? "closed" : "open");
  }

  // Dragging the drawer's bar moves it with the finger; letting go settles it at the nearest stop,
  // or at the next one along after a flick. It listens on the window, and only from press to release,
  // so a release anywhere ends it and nothing after that can move the drawer.
  function startDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    endDrag.current?.();
    dragged.current = false;
    const sv = root.current;
    if (!sv) return;
    const id = e.pointerId;
    const full = window.innerHeight;
    const from = full - e.currentTarget.getBoundingClientRect().bottom;
    // The height goes on just the pieces that move: set on the whole view, it would restyle every strip each frame.
    const pieces = sv.querySelectorAll<HTMLElement>(".svsheetbar, .fab, .svstrip.current .svtext");
    let start = e.clientY;
    let height = from;
    let last = { y: e.clientY, t: e.timeStamp };
    let speed = 0; // px per ms, up is positive
    const listening = new AbortController();

    const finish = () => {
      listening.abort();
      endDrag.current = null;
      delete sv.dataset.dragging;
      pieces.forEach((el) => el.style.removeProperty("--sheet"));
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (ev.pointerType === "mouse" && !ev.buttons) return release(ev); // let go outside the window
      if (!dragged.current) {
        if (Math.abs(ev.clientY - start) < 6) return;
        dragged.current = true;
        start += Math.sign(ev.clientY - start) * 6; // so the drawer doesn't jump by the distance it took to notice
        sv.dataset.dragging = "";
      }
      const dt = ev.timeStamp - last.t;
      if (dt > 0) speed = speed * 0.4 + ((last.y - ev.clientY) / dt) * 0.6;
      last = { y: ev.clientY, t: ev.timeStamp };
      height = Math.max(0, Math.min(full * 0.78, from + start - ev.clientY));
      pieces.forEach((el) => el.style.setProperty("--sheet", `${height}px`));
    };
    const release = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      finish();
      if (!dragged.current) return;
      const at = height / full;
      const stops: [Sheet, number][] = [["closed", 0], ["half", 0.38], ["full", 0.78]];
      const flick = ev.type === "pointerup" && ev.timeStamp - last.t < 80 ? speed : 0;
      const next =
        flick > 0.4
          ? (stops.find(([, h]) => h > at) ?? stops[2])
          : flick < -0.4
            ? (stops.filter(([, h]) => h < at).pop() ?? stops[0])
            : stops.reduce((a, b) => (Math.abs(b[1] - at) < Math.abs(a[1] - at) ? b : a));
      pull(next[0]);
    };
    endDrag.current = finish;
    const { signal } = listening;
    window.addEventListener("pointermove", move, { signal });
    window.addEventListener("pointerup", release, { signal });
    window.addEventListener("pointercancel", release, { signal });
  }
  useEffect(() => () => endDrag.current?.(), []);

  function toggleMenu() {
    setMenu(!menu);
    if (!menu) window.scrollTo({ top: 0 });
  }

  function turnTo(next: Dir) {
    if (next === dir) return;
    const keep = activeRef.current;
    setDir(next);
    localStorage.setItem("scrollDir", next);
    requestAnimationFrame(() => requestAnimationFrame(() => jump(keep, "auto")));
  }

  function switchTo(next: Mode) {
    if (next === mode) return;
    const keep = activeRef.current;
    setMode(next);
    localStorage.setItem("scrollMode", next);
    // After the layout changes, come back to the same strip.
    requestAnimationFrame(() => requestAnimationFrame(() => jump(keep, "auto")));
  }

  // Left and right arrows move a strip at a time in the side-by-side view; the arrow pointing the
  // way the row runs goes forward.
  useEffect(() => {
    if (mode !== "horizontal") return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, select, textarea, button:not(.hot)")) return;
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const forward = (e.key === "ArrowRight") !== rtl;
      jump(activeRef.current + (forward ? 1 : -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const progress = items.length > 1 ? (active / (items.length - 1)) * 100 : 100;

  return (
    <div
      className={`sv sv-${mode}${rtl ? " sv-rtl" : ""} sheet-${sheet}${menu ? " sv-menu" : ""}`}
      ref={root}
      onClick={(e) => {
        // Tapping a panel opens the drawer on its lines; a heading's "show on the art" uncovers the art.
        const t = e.target as HTMLElement;
        if (sheet === "closed" && t.closest(".hot:not([data-silent])") && matchMedia(PHONE).matches) pull("half");
        if (sheet === "full" && t.closest(".toart")) pull("half");
      }}
    >
      <div className="svbar" ref={bar}>
        <div className="wrap svbar-row">
          <div className="seg" role="group" aria-label="Layout">
            <button type="button" aria-pressed={mode === "vertical"} onClick={() => switchTo("vertical")} title="Top to bottom">
              <TabIcon d="M7 3h10a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 17 10H7a1.5 1.5 0 0 1-1.5-1.5v-4A1.5 1.5 0 0 1 7 3zM7 14h10a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 17 21H7a1.5 1.5 0 0 1-1.5-1.5v-4A1.5 1.5 0 0 1 7 14z" />
              <span className="seglabel">Top to bottom</span>
            </button>
            <button type="button" aria-pressed={mode === "horizontal"} onClick={() => switchTo("horizontal")} title="Side by side">
              <TabIcon d="M4.5 5.5h4a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 3 17V7a1.5 1.5 0 0 1 1.5-1.5zM15.5 5.5h4A1.5 1.5 0 0 1 21 7v10a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 14 17V7a1.5 1.5 0 0 1 1.5-1.5z" />
              <span className="seglabel">Side by side</span>
            </button>
          </div>
          {mode === "horizontal" && (
            <div className="seg" role="group" aria-label="Reading direction">
              <button type="button" aria-pressed={dir === "ltr"} onClick={() => turnTo("ltr")} title="Left to right">
                <TabIcon d="M4 12h15M13 6l6 6-6 6" />
                <span className="seglabel">Left to right</span>
              </button>
              <button type="button" aria-pressed={dir === "rtl"} onClick={() => turnTo("rtl")} title="Right to left">
                <TabIcon d="M20 12H5M11 6l-6 6 6 6" />
                <span className="seglabel">Right to left</span>
              </button>
            </div>
          )}
          <p className="small svpos" aria-live="polite">
            {items[active]?.dayLabel} · strip {active + 1} of {items.length}
          </p>
          {mode === "horizontal" && (
            <div className="svstep">
              {/* The left arrow goes back when reading left to right, forward when right to left. */}
              {[rtl ? 1 : -1, rtl ? -1 : 1].map((step, n) => (
                <button
                  key={n}
                  type="button"
                  className="iconbtn"
                  aria-label={step < 0 ? "Previous strip" : "Next strip"}
                  onClick={() => jump(active + step)}
                  disabled={step < 0 ? active === 0 : active === items.length - 1}
                >
                  {n === 0 ? "‹" : "›"}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="svprogress" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div className="svbody">
        <nav className="svtimeline" aria-label="Timeline" ref={rail}>
          <ol>
            {days.map((d, i) => (
              <li key={d.day} className={wholeYear && (i === 0 || days[i - 1].month !== d.month) ? "newmonth" : undefined}>
                {wholeYear && (i === 0 || days[i - 1].month !== d.month) && <span className="svmonth">{d.month}</span>}
                <button
                  ref={(el) => {
                    ticks.current[i] = el;
                  }}
                  type="button"
                  aria-current={i === activeDay ? "step" : undefined}
                  onClick={() => {
                    setMenu(false);
                    jump(d.first);
                  }}
                >
                  <span className="dot" aria-hidden="true" />
                  <span className="svday">{d.label}</span>
                  {d.count > 1 && <span className="small">×{d.count}</span>}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="svstrips" ref={scroller} tabIndex={mode === "horizontal" ? 0 : -1} aria-label="Strips">
          {items.map((it, i) => (
            <article
              key={it.id}
              className={`svstrip${i === active ? " current" : ""}`}
              data-strip
              ref={(el) => {
                strips.current[i] = el;
              }}
              aria-label={`${it.dayLabel}, strip ${i + 1} of ${items.length}`}
            >
              <div className="svart">
                {it.images.length ? (
                  it.images.map((src, n) => (
                    <span key={src} className="shot">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={large(src)}
                        alt={it.images.length > 1 ? `Strip from ${it.dayLabel}, picture ${n + 1}` : `Strip from ${it.dayLabel}`}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                      />
                      {outlines && <PanelOutlines panels={it.panels} image={n} />}
                      <PanelButtons panels={it.panels} image={n} />
                    </span>
                  ))
                ) : (
                  <a className="svmissing" href={it.url} target="_blank" rel="noopener noreferrer">
                    X no longer shows this picture here. Open the post on X.
                  </a>
                )}
              </div>
              <div className="svtext">
                <p className="svdate">
                  <span className="svdatename">{it.dayLabel}</span>{" "}
                  <a href={it.url} target="_blank" rel="noopener noreferrer" className="small">
                    Open on X
                  </a>
                  <PlayStrip />
                </p>
                <div className="svlines">
                <PanelLines panels={it.panels} pictures={it.images.length} />
                {it.note && <p className="note">{it.note}</p>}
                {!it.note && !it.panels.some((p) => p.lines.length) && <p className="small svnone">No words in this strip.</p>}
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
      {mode === "horizontal" && (
        <div
          className="svsheetbar"
          onPointerDown={startDrag}
          onClickCapture={(e) => {
            // The click that ends a drag isn't a tap on the button under it; keyboard clicks have no detail.
            if (dragged.current && e.detail) e.stopPropagation();
            dragged.current = false;
          }}
        >
          <button type="button" className="iconbtn" aria-label="Dates and layout" title="Dates and layout" aria-pressed={menu} onClick={toggleMenu}>
            <TabIcon d="M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM8 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z" />
          </button>
          {[rtl ? 1 : -1, 0, rtl ? -1 : 1].map((step) =>
            step ? (
              <button
                key={step}
                type="button"
                className="iconbtn svturn"
                aria-label={step < 0 ? "Previous strip" : "Next strip"}
                onClick={() => jump(active + step)}
                disabled={step < 0 ? active === 0 : active === items.length - 1}
              >
                {step < 0 !== rtl ? "‹" : "›"}
              </button>
            ) : (
              <button
                key="text"
                type="button"
                className="svpull"
                aria-expanded={sheet !== "closed"}
                onClick={() => pull(sheet === "closed" ? "half" : "closed")}
              >
                <span aria-live="polite">
                  {items[active]?.dayLabel} <span className="small">{active + 1} of {items.length}</span>
                </span>
                <span className="svpullhint">{sheet === "closed" ? "Show text" : "Hide text"}</span>
              </button>
            ),
          )}
        </div>
      )}
      {showStart && (
        <button type="button" className="fab fab-right" aria-label="Back to the start" title="Back to the start" onClick={toStart}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {/* Points the way back: up the page, or along the row toward the first strip. */}
            <path
              d={mode === "vertical" ? "M12 19V5M5 12l7-7 7 7" : rtl ? "M5 12h14M12 5l7 7-7 7" : "M19 12H5M12 19l-7-7 7-7"}
            />
          </svg>
        </button>
      )}
    </div>
  );
}
