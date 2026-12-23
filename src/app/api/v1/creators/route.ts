import { NextResponse } from "next/server";
import {
  CreatorQueryError,
  listLibraryCreators,
  parseCreatorListParams,
} from "@/server/library/creators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  let params;
  try {
    params = parseCreatorListParams(url.searchParams);
  } catch (err) {
    if (err instanceof CreatorQueryError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } },
      );
    }
    throw err;
  }
  try {
    const result = await listLibraryCreators(params);
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "public, max-age=0, must-revalidate" },
    });
  } catch (err) {
    console.error(
      "[library] failed to list creators:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json(
      { error: "Failed to load library creators" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
