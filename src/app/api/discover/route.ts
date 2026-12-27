import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { getDiscoverPageData } from "@/server/discover/query";
import type { SearchParamsRecord } from "@/lib/discover/filters";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sp = new URL(request.url).searchParams;
  const record: SearchParamsRecord = {};
  for (const key of new Set(sp.keys())) {
    const values = sp.getAll(key);
    record[key] = values.length > 1 ? values : values[0];
  }
  try {
    const data = await getDiscoverPageData(
      ctx.workspace.id,
      ctx.workspace.settings,
      record,
    );
    return NextResponse.json({ ok: true, ...data });
  } catch (error) {
    console.error(
      "[api/discover] unexpected error:",
      error instanceof Error ? error.name : "unknown",
    );
    return NextResponse.json(
      { ok: false, error: "Could not load discover feed." },
      { status: 500 },
    );
  }
}
