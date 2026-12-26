import { NextResponse } from "next/server";
import { AgentError } from "./errors";

export function agentErrorResponse(error: unknown): NextResponse {
  if (error instanceof AgentError) {
    return NextResponse.json(
      { ok: false, error: error.message, code: error.code },
      { status: error.status },
    );
  }
  console.error(
    "[api/agents] unexpected error:",
    error instanceof Error ? error.name : "unknown",
  );
  return NextResponse.json(
    { ok: false, error: "Internal server error", code: "INTERNAL_ERROR" },
    { status: 500 },
  );
}
