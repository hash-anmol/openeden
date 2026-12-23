import { NextResponse } from "next/server";
import {
  ChangesQueryError,
  computeChangesEtag,
  etagMatches,
  getChanges,
  parseChangesQuery,
} from "@/server/library/changes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  let since: number;
  let limit: number;
  try {
    const parsed = parseChangesQuery(url.searchParams);
    since = parsed.since;
    limit = parsed.limit;
  } catch (err) {
    if (err instanceof ChangesQueryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } },
      );
    }
    throw err;
  }

  const body = await getChanges(since, limit);
  const etag = computeChangesEtag(body);
  const headers = {
    ETag: etag,
    "Cache-Control": "public, max-age=0, must-revalidate",
  };
  if (etagMatches(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }
  return NextResponse.json(body, { status: 200, headers });
}
