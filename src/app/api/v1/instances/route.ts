import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContextForHeaders } from "@/server/auth/helpers";
import { camelizeKeys } from "@/lib/library/public";
import {
  createIngestInstance,
  extractBearerToken,
  InstanceConflictError,
  isLibraryOpenRegistrationEnabled,
  validateLibraryRegisterToken,
} from "@/server/library/instances";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BodySchema = z
  .object({
    instanceId: z.string().trim().min(1).max(128).optional(),
    token: z.string().trim().min(16).max(512).optional(),
    ingestToken: z.string().trim().min(16).max(512).optional(),
    rateLimit: z.number().int().min(1).max(10_000).optional(),
  })
  .strict();

async function isRegistrationAuthorized(request: Request): Promise<boolean> {
  if (isLibraryOpenRegistrationEnabled()) return true;
  const bearer = extractBearerToken(request.headers.get("authorization"));
  if (validateLibraryRegisterToken(bearer)) return true;
  try {
    const ctx = await getActiveContextForHeaders(request.headers);
    return Boolean(ctx);
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!(await isRegistrationAuthorized(request))) {
    return NextResponse.json(
      { error: "Unauthorized", code: "unauthorized" },
      {
        status: 401,
        headers: { "Cache-Control": "no-store", "WWW-Authenticate": "Bearer" },
      },
    );
  }

  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return NextResponse.json({ error: "Could not read request body" }, { status: 400 });
  }

  let parsedBody: z.infer<typeof BodySchema> = {};
  if (rawText.trim()) {
    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = BodySchema.safeParse(camelizeKeys(json));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid input", code: "invalid_payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    parsedBody = parsed.data;
  }

  try {
    const result = await createIngestInstance({
      instanceId: parsedBody.instanceId,
      token: parsedBody.token ?? parsedBody.ingestToken,
      rateLimit: parsedBody.rateLimit,
    });
    const instance = result.instance;
    const common = {
      created: result.created,
      instanceId: instance.instanceId,
      instance_id: instance.instanceId,
      status: instance.status,
      rateLimit: instance.rateLimit,
      rate_limit: instance.rateLimit,
      createdAt: instance.createdAt.toISOString(),
    };
    if (result.created && result.token) {
      return NextResponse.json(
        { ...common, token: result.token, ingestToken: result.token },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    }
    return NextResponse.json(common, {
      status: result.created ? 201 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    if (err instanceof InstanceConflictError) {
      return NextResponse.json(
        { error: err.message, code: "instance_conflict" },
        { status: 409 },
      );
    }
    console.error(
      "[library] failed to create instance:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json({ error: "Failed to create ingest instance" }, { status: 500 });
  }
}
