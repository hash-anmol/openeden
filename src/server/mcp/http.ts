import { NextResponse } from "next/server";
import { authenticateApiRequest, type ApiTokenAuth } from "./tokens";
import { consumeRateLimit } from "./rate-limit";
import {
  failureEnvelope,
  toFailureEnvelope,
  type ToolEnvelope,
  type ToolFailureEnvelope,
} from "./errors";

export type AuthorizeResult =
  | { ok: true; auth: ApiTokenAuth }
  | { ok: false; response: NextResponse };

export async function authorizeApiRequest(request: Request): Promise<AuthorizeResult> {
  const auth = await authenticateApiRequest(request);
  if (!auth) {
    return {
      ok: false,
      response: NextResponse.json(
        failureEnvelope(
          "auth-expired",
          "Missing, invalid, revoked or expired API token.",
        ) satisfies ToolFailureEnvelope,
        {
          status: 401,
          headers: { "WWW-Authenticate": 'Bearer realm="openeden"' },
        },
      ),
    };
  }
  const limited = consumeRateLimit(auth.tokenId);
  if (!limited.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        failureEnvelope(
          "rate-limited",
          `Rate limit exceeded for this API token. Retry after ${limited.retryAfterSeconds}s.`,
        ) satisfies ToolFailureEnvelope,
        {
          status: 429,
          headers: {
            "Retry-After": String(limited.retryAfterSeconds),
            "X-RateLimit-Limit": String(limited.limit),
            "X-RateLimit-Remaining": "0",
          },
        },
      ),
    };
  }
  return { ok: true, auth };
}

export function envelopeResponse(
  envelope: ToolEnvelope,
  httpStatus: number,
  headers?: Record<string, string>,
): NextResponse {
  return NextResponse.json(envelope, { status: httpStatus, headers });
}

export function failureResponse(error: unknown): NextResponse {
  const { envelope, httpStatus } = toFailureEnvelope(error);
  return NextResponse.json(envelope, { status: httpStatus });
}

export function invalidBodyResponse(message: string): NextResponse {
  return NextResponse.json(failureEnvelope("invalid", message), { status: 400 });
}
