import { NextResponse } from "next/server";
import { getActiveContext, type ActiveContext } from "@/server/auth/helpers";
import { ListError } from "./service";

export async function requireApiContext(): Promise<ActiveContext | null> {
  return getActiveContext();
}

export function unauthorized(): NextResponse {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof ListError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error("lists api error:", err instanceof Error ? err.message : err);
  return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
}

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
