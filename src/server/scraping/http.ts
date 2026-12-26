import { NextResponse } from "next/server";
import {
  ActiveRunError,
  BudgetCapError,
  DailyBudgetCapError,
  NotFoundError,
  ScrapingPausedError,
  ValidationError,
  WorkspaceConcurrencyError,
} from "./errors";

export function unauthorized(): NextResponse {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export function badRequest(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 400 });
}

export function apiError(err: unknown): NextResponse {
  if (err instanceof BudgetCapError) {
    const daily = err instanceof DailyBudgetCapError;
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        scope: daily ? "daily" : "monthly",
        usedUsd: err.usedUsd,
        capUsd: err.capUsd,
        requestedUsd: err.requestedUsd,
      },
      { status: 402 },
    );
  }
  if (err instanceof ScrapingPausedError) {
    return NextResponse.json(
      { error: err.message, code: err.code, reason: err.reason },
      { status: 423 },
    );
  }
  if (err instanceof ActiveRunError) {
    return NextResponse.json({ error: err.message, code: err.code, run: err.run }, { status: 409 });
  }
  if (err instanceof WorkspaceConcurrencyError) {
    return NextResponse.json({ error: err.message, code: err.code, limit: err.limit }, { status: 409 });
  }
  if (err instanceof ValidationError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
  }
  if (err instanceof NotFoundError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
  }
  console.error("[api/scraping] unexpected error:", err instanceof Error ? err.message : "unknown");
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}
