import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { verifications } from "@/db/schema";

export type PasswordResetTokenState = "valid" | "expired" | "invalid";

export async function getPasswordResetTokenState(
  token: string | null | undefined,
): Promise<PasswordResetTokenState> {
  const trimmed = token?.trim();
  if (!trimmed) return "invalid";
  const [row] = await db
    .select({ expiresAt: verifications.expiresAt })
    .from(verifications)
    .where(eq(verifications.identifier, `reset-password:${trimmed}`))
    .limit(1);
  if (!row) return "invalid";
  return row.expiresAt.getTime() > Date.now() ? "valid" : "expired";
}
