// Runs once a day from Vercel Cron: reads new posts, translates strips with images, saves text only.
import { fetchNewPosts, lookupImages, lookupUserId } from "@/lib/x";
import { annotateLines, translateStrip } from "@/lib/translate";
import { loadState, saveState } from "@/lib/store";

export const maxDuration = 300;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const state = await loadState();
  // X_USER_ID is optional: without it, look the account up once and keep the id in state.
  const userId = process.env.X_USER_ID || state.userId || (await lookupUserId("ngnchiikawa"));
  if (state.userId !== userId) state.userId = userId;
  // First run: take only the latest 5 posts so the first bill stays tiny.
  const posts = await fetchNewPosts(userId, state.sinceId, state.sinceId ? 20 : 5);

  // Oldest first, so sinceId only moves past posts that were handled.
  posts.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  let added = 0;
  for (const post of posts) {
    if (post.imageUrls.length > 0 && !state.comics.some((c) => c.postId === post.id)) {
      const t = await translateStrip(post.imageUrls, post.text);
      if (t) {
        state.comics.push({
          postId: post.id,
          url: `https://x.com/ngnchiikawa/status/${post.id}`,
          postedAt: post.createdAt,
          images: post.imageUrls,
          panels: t.panels,
          note: t.note,
          translatedAt: new Date().toISOString(),
        });
        added++;
      }
    }
    state.sinceId = post.id;
  }

  // Picture addresses for strips saved before images were kept (one Post read each, once).
  let imaged = 0;
  const noImages = state.comics.filter((c) => c.images === undefined);
  if (noImages.length > 0) {
    try {
      const found = await lookupImages(noImages.map((c) => c.postId));
      for (const c of noImages) {
        c.images = found.get(c.postId) ?? [];
        imaged++;
      }
    } catch {
      // Try again on the next run.
    }
  }

  // Fill in hiragana readings for saved strips that don't have them yet (text only, a few strips per run).
  let annotated = 0;
  for (const comic of state.comics) {
    if (annotated >= 10) break;
    const missing = comic.panels.flatMap((p) => p.lines).filter((l) => !l.ruby);
    if (missing.length === 0) continue;
    const readings = await annotateLines(missing.map((l) => l.ja));
    if (!readings) continue;
    // A line whose readings don't fit is kept as plain text, so it isn't retried every day.
    missing.forEach((l, i) => (l.ruby = readings[i] ?? [{ text: l.ja, reading: "" }]));
    annotated++;
  }

  await saveState(state);
  return Response.json({ added, seen: posts.length, imaged, annotated });
}
