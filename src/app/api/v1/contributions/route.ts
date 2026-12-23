import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  camelizeKeys,
  hashPayload,
  MAX_CONTRIBUTION_ITEMS,
} from "@/lib/library/public";
import {
  ContributionValidationError,
  parseContributionPayload,
} from "@/lib/library/schemas";
import {
  extractBearerToken,
  verifyIngestToken,
} from "@/server/library/instances";
import {
  IdempotencyConflictError,
  processContribution,
  RateLimitError,
} from "@/server/library/contributions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function errorResponse(
  status: number,
  code: string,
  message: string,
  extraHeaders?: Record<string, string>,
) {
  return NextResponse.json(
    { error: message, code },
    { status, headers: { "Cache-Control": "no-store", ...extraHeaders } },
  );
}

export async function POST(request: Request) {
  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token) {
    return errorResponse(
      401,
      "missing_token",
      "Authorization: Bearer <ingest token> is required",
      { "WWW-Authenticate": "Bearer" },
    );
  }
  const instance = await verifyIngestToken(token);
  if (!instance) {
    return errorResponse(
      401,
      "invalid_token",
      "Invalid or inactive ingest token",
      { "WWW-Authenticate": "Bearer" },
    );
  }

  const idempotencyKeyRaw = request.headers.get("idempotency-key");
  const idempotencyKey = idempotencyKeyRaw?.trim() ?? "";
  if (!idempotencyKey) {
    return errorResponse(
      400,
      "missing_idempotency_key",
      "Idempotency-Key header is required",
    );
  }
  if (idempotencyKey.length > 200) {
    return errorResponse(
      400,
      "invalid_idempotency_key",
      "Idempotency-Key must be at most 200 characters",
    );
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return errorResponse(400, "invalid_body", "Could not read request body");
  }
  let json: unknown;
  try {
    json = rawText.trim() ? JSON.parse(rawText) : {};
  } catch {
    return errorResponse(400, "invalid_json", "Body must be valid JSON");
  }

  let parsed;
  try {
    parsed = parseContributionPayload(json);
  } catch (err) {
    if (err instanceof ContributionValidationError) {
      return errorResponse(err.status, err.code, err.message);
    }
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          error: "Invalid contribution payload",
          code: "invalid_payload",
          details: err.flatten(),
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    throw err;
  }

  if (parsed.items.length > MAX_CONTRIBUTION_ITEMS) {
    return errorResponse(
      400,
      "batch_too_large",
      `Batch too large: maximum ${MAX_CONTRIBUTION_ITEMS} items per request`,
    );
  }

  const payloadHash = hashPayload(camelizeKeys(json));

  try {
    const { result, replayed } = await processContribution({
      instance,
      idempotencyKey,
      payload: parsed,
      payloadHash,
    });
    return NextResponse.json(result, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        ...(replayed ? { "Idempotent-Replayed": "true" } : {}),
      },
    });
  } catch (err) {
    if (err instanceof IdempotencyConflictError) {
      return errorResponse(409, err.code, err.message);
    }
    if (err instanceof RateLimitError) {
      return errorResponse(429, err.code, err.message, {
        "Retry-After": String(err.retryAfterSeconds),
      });
    }
    if (err instanceof ContributionValidationError) {
      return errorResponse(err.status, err.code, err.message);
    }
    console.error(
      "[library] contribution processing failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return errorResponse(500, "internal_error", "Failed to process contribution");
  }
}
