// For scripts/fetch-year.mjs: the same steps as Fetch a month, one call at a time, behind CRON_SECRET.
// Nothing here is shown in the reader. Strips fetched here are translated with Sonnet; the reader and daily run use Opus.
import { retryFailed, startMonth, translateNext, yearStatus } from "@/lib/backfill";

export const maxDuration = 300;

type Body =
  | { action: "status"; year: number }
  | { action: "start"; month: string; recheck?: boolean }
  | { action: "next"; month: string }
  | { action: "retry"; month: string };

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
  switch (body.action) {
    case "status":
      return Response.json(await yearStatus(Number(body.year)));
    case "start":
      return Response.json(await startMonth(String(body.month), body.recheck === true));
    case "next":
      return Response.json(await translateNext(String(body.month), "claude-sonnet-5-5"));
    case "retry":
      return Response.json(await retryFailed(String(body.month)));
    default:
      return Response.json({ error: "unknown action" }, { status: 400 });
  }
}
