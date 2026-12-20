// For scripts/locate-panels.mjs: outlines the panels of strips saved before translation did,
// and puts their lines in them, one strip per call, behind CRON_SECRET. Nothing here is shown in the reader.
import { locatePanels } from "@/lib/panels";
import { loadState, saveState } from "@/lib/store";

export const maxDuration = 300;

type Body = { action: "status" } | { action: "locate"; postId: string; redo?: boolean; trial?: boolean };

export async function POST(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  const state = await loadState();
  const outlinable = (c: (typeof state.comics)[number]) => (c.images?.length ?? 0) > 0 && c.panels.length > 0;
  const needs = (c: (typeof state.comics)[number]) => outlinable(c) && c.panels.some((p) => !p.box);
  const newestFirst = (a: { postId: string }, b: { postId: string }) => (BigInt(a.postId) < BigInt(b.postId) ? 1 : -1);

  if (body.action === "status") {
    // Newest first: the strips most likely to be read.
    const missing = state.comics
      .filter(needs)
      .sort(newestFirst)
      .map((c) => ({ postId: c.postId, postedAt: c.postedAt }));
    // For --redo: the newest strips whether they have boxes or not.
    const newest = state.comics
      .filter(outlinable)
      .sort(newestFirst)
      .slice(0, 50)
      .map((c) => ({ postId: c.postId, postedAt: c.postedAt }));
    const outlined = state.comics.filter((c) => c.panels.length > 0 && c.panels.every((p) => p.box)).length;
    return Response.json({ total: state.comics.length, outlined, missing, newest });
  }

  if (body.action === "locate") {
    const comic = state.comics.find((c) => c.postId === String(body.postId));
    if (!comic) return Response.json({ error: "not found" }, { status: 404 });
    if (!outlinable(comic) || (!needs(comic) && !body.redo)) return Response.json({ postId: comic.postId, ok: true, already: true });
    const { panels, ...result } = await locatePanels(comic.images!, comic.panels);
    if (body.trial) {
      const lines = comic.panels.flatMap((p) => p.lines.map((l) => l.ja));
      return Response.json({ postId: comic.postId, postedAt: comic.postedAt, images: comic.images, trial: true, ok: !!panels, panels: panels?.length, lines, ...result });
    }
    // Claude takes a while, and the reader may have saved something since: put the outlines on a fresh
    // copy, so nothing saved meanwhile is undone, and only if this strip is still as it was.
    const now = await loadState();
    const current = now.comics.find((c) => c.postId === comic.postId);
    if (!current || JSON.stringify(current.panels) !== JSON.stringify(comic.panels)) {
      return Response.json({ postId: comic.postId, postedAt: comic.postedAt, ok: false, changed: true, problem: "the strip was changed in the reader meanwhile", usage: result.usage });
    }
    const had = current.panels.some((p) => p.box);
    if (panels) current.panels = panels;
    // Boxes from an earlier run that can't be confirmed are dropped rather than left wrong.
    else current.panels.forEach((p) => delete p.box);
    // Save straight away, so stopping the script loses nothing.
    if (panels || had) await saveState(now);
    return Response.json({
      postId: comic.postId,
      postedAt: comic.postedAt,
      images: comic.images,
      ok: !!panels,
      panels: panels?.length,
      lines: current.panels.flatMap((p) => p.lines.map((l) => l.ja)),
      ...result,
    });
  }

  return Response.json({ error: "unknown action" }, { status: 400 });
}
