import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return NextResponse.json({
      status: "ok",
      db: "ok",
      demoMode: env.OPENEDEN_DEMO_MODE === "1",
      instanceId: env.OPENEDEN_INSTANCE_ID,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { status: "error", db: "unavailable", error: err instanceof Error ? err.message : "unknown" },
      { status: 503 },
    );
  }
}
