// Reads new posts from one X account through the official X API v2.
// Billing (X pay-per-use): each post returned is one Post read ($0.005 at the time of writing).
// since_id keeps each run to posts it hasn't seen, so each post is normally paid for once.

export type XPost = { id: string; text: string; createdAt: string; imageUrls: string[] };

type Media = { media_key: string; type: string; url?: string };
type TimelineResponse = {
  data?: { id: string; text: string; created_at?: string; attachments?: { media_keys?: string[] } }[];
  includes?: { media?: Media[] };
  meta?: { newest_id?: string; result_count?: number; next_token?: string };
  errors?: unknown[];
};

// Looks up the account's numeric id once (one User read, $0.010); the caller caches it.
export async function lookupUserId(username: string): Promise<string> {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) throw new Error("X_BEARER_TOKEN must be set");
  const res = await fetch(`https://api.x.com/2/users/by/username/${encodeURIComponent(username)}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`X API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = (await res.json()) as { data?: { id: string } };
  if (!body.data?.id) throw new Error(`X account ${username} not found`);
  return body.data.id;
}

export async function fetchNewPosts(userId: string, sinceId: string | null, maxResults = 10): Promise<XPost[]> {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) throw new Error("X_BEARER_TOKEN must be set");

  const params = new URLSearchParams({
    max_results: String(Math.min(Math.max(maxResults, 5), 100)),
    exclude: "retweets,replies",
    expansions: "attachments.media_keys",
    "media.fields": "url,type",
    "tweet.fields": "created_at,attachments",
  });
  if (sinceId) params.set("since_id", sinceId);

  const res = await fetch(`https://api.x.com/2/users/${userId}/tweets?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`X API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = (await res.json()) as TimelineResponse;

  const media = new Map((body.includes?.media ?? []).map((m) => [m.media_key, m]));
  return (body.data ?? []).map((p) => ({
    id: p.id,
    text: p.text,
    createdAt: p.created_at ?? "",
    imageUrls: (p.attachments?.media_keys ?? [])
      .map((k) => media.get(k))
      .filter((m): m is Media => !!m && m.type === "photo" && typeof m.url === "string")
      .map((m) => m.url as string),
  }));
}

// All posts from a time window, oldest pages last. Used by "Fetch a month".
// Only retweets are left out here: X's timeline reaches the 3,200 most recent posts,
// but only 800 when replies are excluded. Posts without pictures are dropped by the caller.
// stats, if given, is filled in for troubleshooting: pages read, posts returned and any notes X sent back.
export type WindowStats = { pages: number; returned: number; notes: string[] };
export async function fetchPostsBetween(
  userId: string,
  startTime: string,
  endTime?: string,
  stats: WindowStats = { pages: 0, returned: 0, notes: [] },
): Promise<XPost[]> {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) throw new Error("X_BEARER_TOKEN must be set");
  const out: XPost[] = [];
  let next: string | undefined;
  for (let page = 0; page < 40; page++) {
    const params = new URLSearchParams({
      max_results: "100",
      exclude: "retweets",
      expansions: "attachments.media_keys",
      "media.fields": "url,type",
      "tweet.fields": "created_at,attachments",
      start_time: startTime,
    });
    if (endTime) params.set("end_time", endTime);
    if (next) params.set("pagination_token", next);
    const res = await fetch(`https://api.x.com/2/users/${userId}/tweets?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`X API ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as TimelineResponse;
    stats.pages++;
    stats.returned += body.data?.length ?? 0;
    for (const e of (body.errors ?? []) as { title?: string; detail?: string }[]) {
      if (stats.notes.length < 5) stats.notes.push(String(e.detail ?? e.title ?? "unknown").slice(0, 200));
    }
    const media = new Map((body.includes?.media ?? []).map((m) => [m.media_key, m]));
    for (const p of body.data ?? []) {
      out.push({
        id: p.id,
        text: p.text,
        createdAt: p.created_at ?? "",
        imageUrls: (p.attachments?.media_keys ?? [])
          .map((k) => media.get(k))
          .filter((m): m is Media => !!m && m.type === "photo" && typeof m.url === "string")
          .map((m) => m.url as string),
      });
    }
    next = body.meta?.next_token;
    if (!next) break;
  }
  return out;
}

// Thrown when X won't let this app use full-archive search, so the caller can fall back to the timeline.
export class SearchRefused extends Error {}

// All of an account's posts with pictures in a time window, from X's full-archive search, which reaches
// back to the account's first post (the timeline stops at about 3,200 posts). Only posts with pictures
// come back, so each Post read is a strip. X allows one search request a second.
export async function searchPostsBetween(
  username: string,
  startTime: string,
  endTime?: string,
  stats: WindowStats = { pages: 0, returned: 0, notes: [] },
): Promise<XPost[]> {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) throw new Error("X_BEARER_TOKEN must be set");
  const out: XPost[] = [];
  let next: string | undefined;
  for (let page = 0; page < 20; page++) {
    if (page > 0) await new Promise((r) => setTimeout(r, 1100));
    const params = new URLSearchParams({
      query: `from:${username} has:images -is:retweet`,
      max_results: "100",
      expansions: "attachments.media_keys",
      "media.fields": "url,type",
      "tweet.fields": "created_at,attachments",
      start_time: startTime,
    });
    if (endTime) params.set("end_time", endTime);
    if (next) params.set("next_token", next);
    const res = await fetch(`https://api.x.com/2/tweets/search/all?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) {
      throw new SearchRefused(`X search ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    if (!res.ok) throw new Error(`X search ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as TimelineResponse;
    stats.pages++;
    stats.returned += body.data?.length ?? 0;
    for (const e of (body.errors ?? []) as { title?: string; detail?: string }[]) {
      if (stats.notes.length < 5) stats.notes.push(String(e.detail ?? e.title ?? "unknown").slice(0, 200));
    }
    const media = new Map((body.includes?.media ?? []).map((m) => [m.media_key, m]));
    for (const p of body.data ?? []) {
      out.push({
        id: p.id,
        text: p.text,
        createdAt: p.created_at ?? "",
        imageUrls: (p.attachments?.media_keys ?? [])
          .map((k) => media.get(k))
          .filter((m): m is Media => !!m && m.type === "photo" && typeof m.url === "string")
          .map((m) => m.url as string),
      });
    }
    next = body.meta?.next_token;
    if (!next) break;
  }
  return out;
}

// Picture addresses for saved posts, up to 100 posts a request (each post returned is one Post read).
// A post X no longer returns (deleted or hidden) comes back with no pictures.
export async function lookupImages(ids: string[]): Promise<Map<string, string[]>> {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) throw new Error("X_BEARER_TOKEN must be set");
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (let i = 0; i < ids.length; i += 100) {
    const params = new URLSearchParams({
      ids: ids.slice(i, i + 100).join(","),
      expansions: "attachments.media_keys",
      "media.fields": "url,type",
      "tweet.fields": "attachments",
    });
    const res = await fetch(`https://api.x.com/2/tweets?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`X API ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as TimelineResponse;
    const media = new Map((body.includes?.media ?? []).map((m) => [m.media_key, m]));
    for (const p of body.data ?? []) {
      out.set(
        p.id,
        (p.attachments?.media_keys ?? [])
          .map((k) => media.get(k))
          .filter((m): m is Media => !!m && m.type === "photo" && typeof m.url === "string")
          .map((m) => m.url as string),
      );
    }
  }
  return out;
}
