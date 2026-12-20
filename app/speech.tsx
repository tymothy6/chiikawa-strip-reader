"use client";
// Voiceover with the browser's own speech: the Japanese of one line, or a whole strip line by line
// with the line being read highlighted. Lines carry what to say in data-say, with kanji already
// swapped for their saved hiragana readings, so the voice doesn't have to guess how to read them.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

type Now = { line: HTMLElement | null; strip: Element | null };
let now: Now = { line: null, strip: null };
const subs = new Set<() => void>();
const set = (next: Now) => {
  now = next;
  subs.forEach((f) => f());
};
const useNow = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => now,
    () => now,
  );

// Calls back with the line being read, or null when nothing is; returns a way to stop.
export function watchSpeech(f: (line: HTMLElement | null) => void) {
  const tell = () => f(now.line);
  subs.add(tell);
  return () => void subs.delete(tell);
}

export const RATES = [
  { value: "0.6", label: "Slow" },
  { value: "0.8", label: "Relaxed" },
  { value: "1", label: "Normal" },
];
const rate = () => Number(localStorage.getItem("speechRate")) || 1;

// The device's Japanese voices, kept as the browser fills the list in (often only after the page loads).
let voices: SpeechSynthesisVoice[] = [];
const loadVoices = () => {
  const list = speechSynthesis.getVoices();
  if (list.length) voices = list;
};

// The best Japanese voice: voices on the device first (online ones, like Google's, can cut out and
// leave the browser speaking English or not at all), then higher-quality versions and standard voices
// (Apple's Kyoko and Otoya, Microsoft's), with Apple's novelty voices (Eddy, Grandma…) last.
const GOOD = /kyoko|otoya|o-ren|hattori|google|haruka|nanami|ayumi|ichiro|sayaka|keita|aoi|daichi|mayu|naoki|shiori/i;
const NOVELTY = /eddy|flo\b|grandma|grandpa|reed|rocko|sandy|shelley/i;
function voice(): SpeechSynthesisVoice | undefined {
  const score = (v: SpeechSynthesisVoice) =>
    (v.localService ? 8 : 0) +
    (/premium|enhanced|natural|neural/i.test(v.name) ? 4 : 0) +
    (GOOD.test(v.name) ? 3 : 0) -
    (NOVELTY.test(v.name) ? 6 : 0);
  return voices.filter((v) => /^ja\b/i.test(v.lang.replace("_", "-"))).sort((a, b) => score(b) - score(a))[0];
}

// Until the list has loaded, a play waits for it (up to a second) rather than let the browser use
// its default voice, which is usually English.
function whenVoices(go: () => void) {
  loadVoices();
  if (voices.length) return go();
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    speechSynthesis.removeEventListener("voiceschanged", onChange);
    loadVoices();
    go();
  };
  const onChange = () => once();
  speechSynthesis.addEventListener("voiceschanged", onChange);
  setTimeout(once, 1000);
}

let run = 0; // each play gets a number; speech still finishing from an older one is ignored
let current: SpeechSynthesisUtterance | null = null; // held so the browser can't drop it mid-line
let timers: number[] = [];
const clearTimers = () => {
  timers.forEach(clearTimeout);
  timers = [];
};

function stop() {
  run++;
  clearTimers();
  current = null;
  speechSynthesis.cancel();
  now.line?.classList.remove("speaking");
  if (now.line || now.strip) set({ line: null, strip: null });
}

// Says one line, then calls done. Browsers sometimes never start (speech left paused or stuck)
// or never report the end, so it checks on both: no start within 2.5 seconds resets speech and
// tries once more, and a line that runs well past its length counts as finished.
function say(text: string, id: number, done: () => void, retried = false) {
  if (id !== run) return;
  if (speechSynthesis.paused) speechSynthesis.resume();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ja-JP";
  const v = voice();
  if (v) u.voice = v;
  u.rate = rate();
  current = u;
  let started = false;
  let finished = false;
  const finish = () => {
    if (finished || id !== run) return;
    finished = true;
    clearTimers();
    done();
  };
  u.onstart = () => {
    started = true;
    const longest = 2500 + (text.length * 350) / u.rate; // Japanese is read at well under 350 ms a character
    timers.push(window.setTimeout(finish, longest));
  };
  u.onend = finish;
  u.onerror = (e) => {
    if (e.error !== "interrupted" && e.error !== "canceled") finish();
  };
  speechSynthesis.speak(u);
  timers.push(
    window.setTimeout(() => {
      if (started || finished || id !== run) return;
      clearTimers();
      speechSynthesis.cancel();
      if (!retried) return say(text, id, done, true);
      console.warn("Voiceover: the browser's speech didn't start; skipping this line.");
      finish();
    }, 2500),
  );
}

function play(lines: HTMLElement[], strip: Element | null) {
  stop();
  const id = run;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const next = (i: number) => {
    if (id !== run) return;
    now.line?.classList.remove("speaking");
    if (i >= lines.length) return set({ line: null, strip: null });
    const el = lines[i];
    el.classList.add("speaking");
    if (strip) el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reduce ? "auto" : "smooth" });
    set({ line: el, strip });
    say(el.dataset.say ?? "", id, () => next(i + 1));
  };
  // Starts inside the tap when the voices are ready, which phones need before they'll speak at all.
  whenVoices(() => next(0));
}

// Buttons appear only where the browser can speak, after the page loads (so the server's HTML matches).
let listening = false;
function useCanSpeak() {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    setOk(true);
    if (listening) return;
    listening = true;
    loadVoices();
    speechSynthesis.addEventListener("voiceschanged", loadVoices);
    window.addEventListener("pagehide", stop);
  }, []);
  return ok;
}

const Icon = ({ playing }: { playing: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    {playing ? <rect x="6" y="6" width="12" height="12" rx="2" /> : <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />}
  </svg>
);

// Plays one line; sits next to the speaker's name.
export function SayLine() {
  const ok = useCanSpeak();
  const ref = useRef<HTMLButtonElement>(null);
  const current = useNow();
  if (!ok) return null;
  const line = ref.current?.closest<HTMLElement>(".line") ?? null;
  const playing = !!line && current.line === line && !current.strip;
  return (
    <button
      ref={ref}
      type="button"
      className="say"
      aria-label={playing ? "Stop" : "Play this line in Japanese"}
      title={playing ? "Stop" : "Play this line"}
      onClick={(e) => {
        const el = e.currentTarget.closest<HTMLElement>(".line");
        if (!el) return;
        if (now.line === el && !now.strip) stop();
        else play([el], null);
      }}
    >
      <Icon playing={playing} />
    </button>
  );
}

// Plays every line of the strip it's in, in order.
export function PlayStrip() {
  const ok = useCanSpeak();
  const ref = useRef<HTMLButtonElement>(null);
  const current = useNow();
  if (!ok) return null;
  const strip = ref.current?.closest("[data-strip]") ?? null;
  const playing = !!strip && current.strip === strip;
  return (
    <button
      ref={ref}
      type="button"
      className="playstrip"
      aria-pressed={playing}
      onClick={(e) => {
        const root = e.currentTarget.closest("[data-strip]");
        if (!root) return;
        if (now.strip === root) return stop();
        const lines = [...root.querySelectorAll<HTMLElement>(".line[data-say]")].filter((l) => l.dataset.say?.trim());
        if (lines.length) play(lines, root);
      }}
    >
      <Icon playing={playing} />
      {playing ? "Stop" : "Play strip"}
    </button>
  );
}

// How fast the voice reads, saved for next time.
export function SpeechSpeed() {
  const ok = useCanSpeak();
  const [value, setValue] = useState("1");
  useEffect(() => setValue(localStorage.getItem("speechRate") ?? "1"), []);
  if (!ok) return null;
  return (
    <label className="small speed">
      Voice speed{" "}
      <select
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          localStorage.setItem("speechRate", e.target.value);
        }}
      >
        {RATES.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>
    </label>
  );
}
