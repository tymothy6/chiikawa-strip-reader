"use client";
// Small pieces that run in the browser: theme menu, year menu, readings toggle, search, X embeds, the date drawer and back to top.
import { useEffect, useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";

type Pref = "system" | "light" | "dark";

function resolvedTheme(): "light" | "dark" {
  const t = document.documentElement.dataset.theme;
  if (t === "light" || t === "dark") return t;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const LABELS: Record<Pref, string> = { system: "Match device", light: "Light", dark: "Dark" };
const PREFS: Pref[] = ["system", "light", "dark"];

function ThemeIcon({ pref }: { pref: Pref }) {
  const common = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (pref === "light")
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  if (pref === "dark")
    return (
      <svg {...common}>
        <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
      </svg>
    );
  return (
    <svg {...common}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

// An icon button that opens a small menu: Match device, Light or Dark.
export function ThemeSwitch() {
  const [pref, setPref] = useState<Pref>("system");
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    const t = localStorage.getItem("theme");
    if (t === "light" || t === "dark") setPref(t);
  }, []);

  useEffect(() => {
    if (!open) return;
    items.current[PREFS.indexOf(pref)]?.focus();
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
    // Focus the checked item only when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function choose(p: Pref) {
    setPref(p);
    if (p === "system") {
      delete document.documentElement.dataset.theme;
      localStorage.removeItem("theme");
    } else {
      document.documentElement.dataset.theme = p;
      localStorage.setItem("theme", p);
    }
    window.dispatchEvent(new Event("themechange"));
    setOpen(false);
    button.current?.focus();
  }

  function onMenuKey(e: KeyboardEvent) {
    const i = items.current.findIndex((el) => el === document.activeElement);
    const move = (n: number) => {
      e.preventDefault();
      items.current[(n + PREFS.length) % PREFS.length]?.focus();
    };
    if (e.key === "ArrowDown") move(i + 1);
    else if (e.key === "ArrowUp") move(i - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(PREFS.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === "Tab") setOpen(false);
  }

  return (
    <div className="menuwrap" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="iconbtn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="theme-menu"
        aria-label={`Colour theme: ${LABELS[pref]}`}
        title={`Colour theme: ${LABELS[pref]}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <ThemeIcon pref={pref} />
      </button>
      {open && (
        <div id="theme-menu" role="menu" aria-label="Colour theme" className="menu" onKeyDown={onMenuKey}>
          {PREFS.map((p, i) => (
            <button
              key={p}
              ref={(el) => {
                items.current[i] = el;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={pref === p}
              tabIndex={-1}
              onClick={() => choose(p)}
            >
              <ThemeIcon pref={p} />
              {LABELS[p]}
              {pref === p && (
                <span className="tick" aria-hidden="true">
                  ✓
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReadingsToggle() {
  const [on, setOn] = useState(true);
  useEffect(() => setOn(!document.documentElement.classList.contains("nofuri")), []);
  return (
    <label className="small">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          setOn(e.target.checked);
          document.documentElement.classList.toggle("nofuri", !e.target.checked);
          localStorage.setItem("furigana", e.target.checked ? "1" : "0");
        }}
      />{" "}
      Show hiragana readings over kanji
    </label>
  );
}

// Romaji tips on kana (hover, or tap on touch screens); off adds .noromaji to <html>.
export function RomajiToggle() {
  const [on, setOn] = useState(true);
  useEffect(() => setOn(!document.documentElement.classList.contains("noromaji")), []);
  return (
    <label className="small">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          setOn(e.target.checked);
          document.documentElement.classList.toggle("noromaji", !e.target.checked);
          localStorage.setItem("romaji", e.target.checked ? "1" : "0");
          if (!e.target.checked) document.querySelectorAll(".ro.on").forEach((el) => el.classList.remove("on"));
        }}
      />{" "}
      Show romaji on kana
    </label>
  );
}

export function Search() {
  return (
    <input
      type="search"
      placeholder="Search translations"
      aria-label="Search translations"
      onInput={(e) => {
        const q = e.currentTarget.value.trim().toLowerCase();
        document.querySelectorAll<HTMLElement>("[data-search]").forEach((el) => {
          el.hidden = q !== "" && !(el.dataset.search ?? "").includes(q);
        });
      }}
    />
  );
}

type Twttr = { widgets: { load: (el?: Element) => Promise<unknown> } };
let widgets: Promise<Twttr | null> | null = null;
function loadWidgets(): Promise<Twttr | null> {
  if (widgets) return widgets;
  widgets = new Promise((resolve) => {
    const w = window as unknown as { twttr?: Twttr };
    if (w.twttr?.widgets) return resolve(w.twttr);
    const s = document.createElement("script");
    s.src = "https://platform.twitter.com/widgets.js";
    s.async = true;
    s.onload = () => resolve(w.twttr ?? null);
    s.onerror = () => resolve(null);
    document.body.appendChild(s);
  });
  return widgets;
}

// X's official embed, redrawn in the matching theme when the theme changes.
export function Embed({ url }: { url: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState<"light" | "dark" | null>(null);

  useEffect(() => {
    const update = () => setTheme(resolvedTheme());
    update();
    const mq = matchMedia("(prefers-color-scheme: dark)");
    window.addEventListener("themechange", update);
    mq.addEventListener("change", update);
    return () => {
      window.removeEventListener("themechange", update);
      mq.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    const box = ref.current;
    if (!box || !theme) return;
    box.replaceChildren();
    const quote = document.createElement("blockquote");
    quote.className = "twitter-tweet";
    quote.dataset.dnt = "true";
    quote.dataset.theme = theme;
    const link = document.createElement("a");
    link.href = url;
    link.textContent = "View the post on X";
    quote.appendChild(link);
    box.appendChild(quote);
    loadWidgets().then((tw) => tw?.widgets.load(box));
  }, [theme, url]);

  return (
    <div className="embed" ref={ref}>
      <a href={url}>View the post on X</a>
    </div>
  );
}

// The Fetch button shows that the work is running, since a batch can take a few minutes.
// The date browser and Fetch a month: a sticky sidebar on wide screens, a drawer from the left on phones.
export function SideDrawer({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const mq = matchMedia("(max-width: 900px)");
    const update = () => {
      setNarrow(mq.matches);
      if (!mq.matches) setOpen(false);
    };
    update();
    mq.addEventListener("change", update);
    // Fetch a month reports here, so a phone shows its progress while the drawer is closed.
    const onProgress = (e: Event) => setProgress((e as CustomEvent<string | null>).detail);
    window.addEventListener("fetch-progress", onProgress);
    return () => {
      mq.removeEventListener("change", update);
      window.removeEventListener("fetch-progress", onProgress);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>(".drawer-close")?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        opener.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  function close() {
    setOpen(false);
    opener.current?.focus();
  }

  return (
    <>
      <button
        ref={opener}
        type="button"
        className="fab fab-left drawer-open"
        aria-expanded={open}
        aria-controls="side"
        onClick={() => {
          setOpen(true);
          // A finished result has been seen once the drawer opens; a running count stays.
          if (progress === "Done" || progress === "Needs a look") setProgress(null);
        }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
        Dates
        {progress && (
          <span className={`fab-badge${progress === "Needs a look" ? " warn" : ""}`}>
            <span className="sr-only">, Fetch a month: </span>
            {progress}
          </span>
        )}
      </button>
      {open && <div className="scrim" onClick={close} aria-hidden="true" />}
      <aside
        id="side"
        ref={panel}
        className={`side${open ? " open" : ""}`}
        aria-label="Browse by date and fetch a month"
        role={narrow ? "dialog" : undefined}
        aria-modal={narrow && open ? true : undefined}
        inert={narrow && !open}
        onClick={(e) => {
          // Jumping to a month or day closes the drawer so the strip is in view.
          if (narrow && (e.target as HTMLElement).closest('a[href^="#"]')) setOpen(false);
        }}
      >
        {narrow && (
          <button type="button" className="drawer-close link small" onClick={close}>
            Close
          </button>
        )}
        {children}
      </aside>
    </>
  );
}

// A round button that appears once you've scrolled down, and takes you back to the top.
export function BackToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const onScroll = () => setShow(window.scrollY > 600);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  if (!show) return null;
  return (
    <button
      type="button"
      className="fab fab-right"
      aria-label="Back to top"
      title="Back to top"
      onClick={() => {
        const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
        document.getElementById("top")?.focus({ preventScroll: true });
      }}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 19V5M5 12l7-7 7 7" />
      </svg>
    </button>
  );
}

// The sidebar's year picker: a button that opens a list of years. Opening it changes nothing;
// the page moves to another year only when one is chosen.
export function YearMenu({ years, current }: { years: { year: string; label: string; count: number }[]; current: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState(current);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const strips = (n: number) => `${n} strip${n === 1 ? "" : "s"}`;
  const shown = years.find((y) => y.year === chosen) ?? years[0];

  useEffect(() => setChosen(current), [current]);

  useEffect(() => {
    if (!open) return;
    items.current[Math.max(0, years.findIndex((y) => y.year === chosen))]?.focus();
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
    // Focus the chosen year only when the list opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function choose(year: string) {
    setOpen(false);
    button.current?.focus();
    if (year === current) return;
    setChosen(year);
    startTransition(() => router.push(`/?year=${year}`));
  }

  function onListKey(e: KeyboardEvent) {
    const i = items.current.findIndex((el) => el === document.activeElement);
    const move = (n: number) => {
      e.preventDefault();
      items.current[(n + years.length) % years.length]?.focus();
    };
    if (e.key === "ArrowDown") move(i + 1);
    else if (e.key === "ArrowUp") move(i - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(years.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === "Tab") setOpen(false);
  }

  if (!shown) return null;
  return (
    <div className="menuwrap yearmenu" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="yearbtn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="year-menu"
        aria-busy={pending}
        aria-label={`Year: ${shown.label}, ${strips(shown.count)}. Choose another year`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="yearbtn-year">{shown.label}</span>
        <span className="small">{pending ? "Loading…" : strips(shown.count)}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="chev">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div id="year-menu" role="menu" aria-label="Year" className="menu yearlist" onKeyDown={onListKey}>
          {years.map((y, i) => (
            <button
              key={y.year}
              ref={(el) => {
                items.current[i] = el;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={y.year === chosen}
              tabIndex={-1}
              onClick={() => choose(y.year)}
            >
              {y.label}
              <span className="small">{strips(y.count)}</span>
              {y.year === chosen && (
                <span className="tick" aria-hidden="true">
                  ✓
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Romaji tips on touch screens, where there's no hover: tapping kana (or a word with a reading)
// shows its romaji; tapping it again, tapping elsewhere or scrolling away hides it.
export function RomajiTaps() {
  useEffect(() => {
    if (!matchMedia("(hover: none)").matches) return;
    let open: Element | null = null;
    const close = () => {
      open?.classList.remove("on");
      open = null;
    };
    const onClick = (e: MouseEvent) => {
      const off = document.documentElement.classList.contains("noromaji");
      const hit = off ? null : ((e.target as Element | null)?.closest?.(".ro") ?? null);
      if (hit && hit === open) return close();
      close();
      if (!hit) return;
      hit.classList.add("on");
      open = hit;
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, { passive: true });
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close);
    };
  }, []);
  return null;
}
