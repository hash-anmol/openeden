import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

export const KEY_VERSION = 1;
const AAD_SEPARATOR = "|";
const SALT = createHash("sha256").update("openeden:hkdf-salt:v1").digest();

export interface SecretContext {
  workspaceId: string;
  connectionId: string;
  provider: string;
  masterKey: string;
  keyVersion?: number;
}

export interface EncryptedSecret {
  ciphertext: string;
  keyVersion: number;
  last4: string;
}

export function buildAad(ctx: Pick<SecretContext, "workspaceId" | "connectionId" | "provider">): Buffer {
  return Buffer.from(
    [ctx.workspaceId, ctx.connectionId, ctx.provider].join(AAD_SEPARATOR),
    "utf8",
  );
}

export function deriveKey(masterKey: string, info = "openeden:provider-secrets:v1"): Buffer {
  const prk = createHmac("sha256", SALT).update(masterKey, "utf8").digest();
  const okm = createHmac("sha256", prk)
    .update(Buffer.concat([Buffer.from(info, "utf8"), Buffer.from([1])]))
    .digest();
  return okm.subarray(0, 32);
}

export function encryptSecret(plaintext: string, ctx: SecretContext): EncryptedSecret {
  const key = deriveKey(ctx.masterKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(buildAad(ctx));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([iv, tag, encrypted]).toString("base64");
  return {
    ciphertext: packed,
    keyVersion: ctx.keyVersion ?? KEY_VERSION,
    last4: plaintext.length >= 4 ? plaintext.slice(-4) : plaintext,
  };
}

export function decryptSecret(ciphertext: string, ctx: SecretContext): string {
  const key = deriveKey(ctx.masterKey);
  const packed = Buffer.from(ciphertext, "base64");
  if (packed.length < 28) throw new Error("Invalid ciphertext");
  const iv = packed.subarray(0, 12);
  const tag = packed.subarray(12, 28);
  const encrypted = packed.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(buildAad(ctx));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function maskSecret(last4?: string | null): string {
  return last4 ? `••••••••${last4}` : "••••••••";
}
