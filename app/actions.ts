"use server";
// Form actions on the reader page. Only someone signed in can run them.
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { retryFailed, startMonth, translateNext, type StartResult, type StepResult } from "@/lib/backfill";
import { loadState, saveState } from "@/lib/store";
import { TZ } from "@/lib/timezone";
import { annotateLines, type Line } from "@/lib/translate";

// "Fetch a month", called from the browser one step at a time so the page can show progress.
// Each returns signedout instead of redirecting, so the page can say so in place.
export async function startFetch(
  month: string,
  recheck = false,
): Promise<StartResult | { month: string; error: "signedout" }> {
  if (!(await auth())) return { month, error: "signedout" };
  return startMonth(month, recheck);
}

export async function fetchNextStrip(month: string): Promise<StepResult | { outcome: "signedout" }> {
  if (!(await auth())) return { outcome: "signedout" };
  return translateNext(month);
}

export async function retryFailedStrips(month: string) {
  if (!(await auth())) return null;
  return retryFailed(month);
}

// Saves hand corrections to one strip: speaker, English, Japanese and the note.
// A changed Japanese line gets fresh hiragana readings; if that fails, the daily run adds them.
export async function saveCorrection(formData: FormData) {
  if (!(await auth())) redirect("/signin");
  const postId = String(formData.get("postId") ?? "");
  const state = await loadState();
  const comic = state.comics.find((c) => c.postId === postId);
  if (!comic) redirect("/");

  const field = (name: string) => {
    const v = formData.get(name);
    return typeof v === "string" ? v.trim() : null;
  };
  const changedJa: Line[] = [];
  comic.panels.forEach((panel, pi) => {
    panel.lines = panel.lines.filter((line, li) => {
      const key = `${pi}-${li}`;
      if (formData.get(`remove-${key}`) === "on") return false;
      const speaker = field(`speaker-${key}`);
      const en = field(`en-${key}`);
      const ja = field(`ja-${key}`);
      if (speaker !== null) line.speaker = speaker || "?";
      if (en !== null) line.en = en;
      if (ja !== null && ja !== line.ja) {
        line.ja = ja;
        delete line.ruby;
        if (ja) changedJa.push(line);
      }
      return true;
    });
  });
  // Panels on the art stay even with no lines left, so the numbers still match it.
  comic.panels = comic.panels.filter((p) => p.lines.length > 0 || p.box);
  const note = field("note");
  if (note !== null) comic.note = note;
  comic.editedAt = new Date().toISOString();

  if (changedJa.length > 0) {
    try {
      const readings = await annotateLines(changedJa.map((l) => l.ja));
      readings?.forEach((r, i) => {
        if (r) changedJa[i].ruby = r;
      });
    } catch {
      // Leave the readings for the daily run.
    }
  }

  await saveState(state);
  // Come back to the same year's page, so the strip is still there.
  const year = comic.postedAt
    ? new Intl.DateTimeFormat("en-CA", { year: "numeric", timeZone: TZ }).format(new Date(comic.postedAt))
    : "undated";
  redirect(`/?year=${year}&saved=${encodeURIComponent(postId)}#e-${postId}`);
}
