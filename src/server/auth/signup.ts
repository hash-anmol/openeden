import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { parseBoolEnv } from "@/lib/library/public";
import { invitations } from "@/db/schema";

export function isOpenSignUpEnabled(): boolean {
  const raw = process.env.ALLOW_OPEN_SIGNUP ?? env.ALLOW_OPEN_SIGNUP;
  return parseBoolEnv(raw, false);
}

export function extractInviteToken(request?: Request, body?: unknown): string | null {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const record = body as Record<string, unknown>;
    const bodyToken = record.inviteToken ?? record.invite;
    if (typeof bodyToken === "string" && bodyToken.trim()) return bodyToken.trim();
  }
  if (!request) return null;
  const headerToken =
    request.headers.get("x-invite-token") ?? request.headers.get("x-openeden-invite");
  if (headerToken?.trim()) return headerToken.trim();
  try {
    const url = new URL(request.url);
    const queryToken = url.searchParams.get("invite") ?? url.searchParams.get("inviteToken");
    return queryToken?.trim() || null;
  } catch {
    return null;
  }
}

export async function isValidInviteToken(token: string | null | undefined): Promise<boolean> {
  if (!token) return false;
  const trimmed = token.trim();
  if (!trimmed) return false;
  const [invite] = await db
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(
        eq(invitations.token, trimmed),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return Boolean(invite);
}

export async function isPublicSignUpAllowed(request?: Request, body?: unknown): Promise<boolean> {
  if (isOpenSignUpEnabled()) return true;
  const inviteToken = extractInviteToken(request, body);
  return Boolean(inviteToken && (await isValidInviteToken(inviteToken)));
}
