// Keeps the reader private: anyone not signed in goes to the sign-in page. The daily job and the
// year and panel scripts check CRON_SECRET themselves.
import { NextResponse } from "next/server";
import { auth } from "@/auth";

const open = ["/api/collect", "/api/backfill", "/api/panels", "/api/auth", "/signin"];

export default auth((req) => {
  const path = req.nextUrl.pathname;
  if (open.some((p) => path === p || path.startsWith(`${p}/`))) return NextResponse.next();
  if (req.auth) return NextResponse.next();
  return NextResponse.redirect(new URL("/signin", req.nextUrl.origin));
});

export const config = { matcher: "/((?!_next/static|_next/image|favicon.ico).*)" };
