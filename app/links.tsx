"use client";
// Ties the panels on the art (.hot, from PanelButtons) to their lines (.pnl, from PanelLines), within
// each strip ([data-strip]): pointing at one marks the other, tapping one brings the other into view,
// and the panel being read aloud, or scrolled to in the side-by-side view, is outlined on the art.
// One set of listeners covers every strip, as a year's scroll can hold hundreds.
import { useEffect } from "react";
import { watchSpeech } from "./speech";

const LIT = 2000; // how long a tapped panel and its lines stay lit, in ms
const behavior = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth") as ScrollBehavior;

type Pair = { hot: HTMLElement; lines: HTMLElement | null };

// The panel an element belongs to: its place on the art, and its lines if it has any.
function pairOf(target: EventTarget | null): Pair | null {
  const el = (target as Element | null)?.closest?.<HTMLElement>(".hot, .pnl");
  const strip = el?.closest("[data-strip]");
  if (!el || !strip) return null;
  const find = (kind: string) => strip.querySelector<HTMLElement>(`.${kind}[data-panel="${el.dataset.panel}"]`);
  const hot = find("hot");
  return hot && { hot, lines: find("pnl") };
}

// One panel at a time carries each mark.
function marker(name: string) {
  let on: Pair | null = null;
  return (next: Pair | null) => {
    if (on?.hot === next?.hot) return;
    for (const el of [on?.hot, on?.lines]) el?.classList.remove(name);
    for (const el of [next?.hot, next?.lines]) el?.classList.add(name);
    on = next;
  };
}

export function PanelLinks() {
  useEffect(() => {
    const point = marker("pointed");
    const pick = marker("picked");
    const speak = marker("spoken");
    let timer = 0;

    const onOver = (e: PointerEvent) => {
      if (e.pointerType === "mouse") point(pairOf(e.target));
    };
    const onLeave = () => point(null);
    // Keyboard focus counts as pointing; a click's focus doesn't, or the mark would stay behind.
    const onFocus = (e: FocusEvent) => {
      if ((e.target as Element).matches(":focus-visible")) point(pairOf(e.target));
    };

    const onClick = (e: MouseEvent) => {
      const from = (e.target as Element | null)?.closest?.(".hot, .toart");
      const pair = from && pairOf(from);
      if (!pair) return;
      pick(null); // tapping the same one again lights it afresh
      pick(pair);
      clearTimeout(timer);
      timer = window.setTimeout(() => pick(null), LIT);
      if (!from.matches(".hot")) {
        const art = pair.hot.closest<HTMLElement>(".svart");
        const shot = pair.hot.closest(".shot");
        if (!art || !shot || getComputedStyle(art).overflowX !== "auto") {
          return pair.hot.scrollIntoView({ block: "nearest", inline: "nearest", behavior: behavior() });
        }
        // Phones, side by side: swipe the strip's own pictures to the one with this panel.
        const a = art.getBoundingClientRect();
        const s = shot.getBoundingClientRect();
        return art.scrollTo({ left: art.scrollLeft + s.left + s.width / 2 - a.left - a.width / 2, behavior: behavior() });
      }
      if (!pair.lines) return;
      const pane = pair.lines.closest<HTMLElement>(".svlines");
      if (pane && getComputedStyle(pane).overflowY === "auto") {
        // Side by side, only the text beside the art moves.
        const top = pane.scrollTop + pair.lines.getBoundingClientRect().top - pane.getBoundingClientRect().top;
        pane.scrollTo({ top, behavior: behavior() });
      } else {
        pair.lines.scrollIntoView({ block: "nearest", inline: "nearest", behavior: behavior() });
      }
    };

    // Side by side: the panel whose heading is pinned at the top of the text stays faintly outlined.
    const onScroll = (e: Event) => {
      const pane = e.target as HTMLElement;
      if (!(pane instanceof HTMLElement) || !pane.matches(".svlines")) return;
      const top = pane.getBoundingClientRect().top + 8;
      const at = pane.scrollTop > 4 ? [...pane.querySelectorAll<HTMLElement>(".pnl")].filter((p) => p.getBoundingClientRect().top <= top).pop() : undefined;
      const hot = at && pairOf(at)?.hot;
      pane.closest("[data-strip]")?.querySelectorAll(".hot.reading").forEach((el) => el !== hot && el.classList.remove("reading"));
      hot?.classList.add("reading");
    };

    const unwatch = watchSpeech((line) => speak(pairOf(line)));
    document.addEventListener("pointerover", onOver);
    document.documentElement.addEventListener("pointerleave", onLeave);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("click", onClick);
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      unwatch();
      clearTimeout(timer);
      [point, pick, speak].forEach((mark) => mark(null));
      document.removeEventListener("pointerover", onOver);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("click", onClick);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, []);
  return null;
}
