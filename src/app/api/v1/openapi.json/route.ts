import { NextResponse } from "next/server";
import { buildOpenApiDocument } from "@/server/mcp/tools";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(buildOpenApiDocument(), {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
