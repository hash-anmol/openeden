import { describe, expect, it } from "vitest";
import {
  buildAad,
  decryptSecret,
  deriveKey,
  encryptSecret,
  maskSecret,
  sha256Hex,
} from "@/lib/crypto";

const masterKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const ctx = {
  workspaceId: "ws-demo",
  connectionId: "conn-apify",
  provider: "apify",
  masterKey,
};

describe("crypto", () => {
  it("derives a deterministic 32-byte HKDF subkey", () => {
    const k1 = deriveKey(masterKey);
    const k2 = deriveKey(masterKey);
    expect(k1).toHaveLength(32);
    expect(k1.equals(k2)).toBe(true);
    expect(k1.equals(deriveKey(masterKey, "other"))).toBe(false);
    expect(k1.equals(deriveKey("different-master-key"))).toBe(false);
  });

  it("round-trips a secret with AES-256-GCM and AAD", () => {
    const token = "apify_api_demo_1234567890abcdef";
    const enc = encryptSecret(token, ctx);
    expect(enc.ciphertext).not.toContain(token);
    expect(enc.last4).toBe("cdef");
    expect(enc.keyVersion).toBe(1);
    expect(decryptSecret(enc.ciphertext, ctx)).toBe(token);
  });

  it("uses a fresh random IV each time", () => {
    const a = encryptSecret("apify_api_same_token", ctx).ciphertext;
    const b = encryptSecret("apify_api_same_token", ctx).ciphertext;
    expect(a).not.toBe(b);
  });

  it("rejects tampering and mismatched AAD or master key", () => {
    const enc = encryptSecret("apify_api_secret1234", ctx);
    expect(() =>
      decryptSecret(enc.ciphertext, { ...ctx, workspaceId: "ws-other" }),
    ).toThrow();
    expect(() =>
      decryptSecret(enc.ciphertext, { ...ctx, provider: "other" }),
    ).toThrow();
    expect(() =>
      decryptSecret(enc.ciphertext, { ...ctx, masterKey: "different" }),
    ).toThrow();
    const flipped = Buffer.from(enc.ciphertext, "base64");
    flipped[flipped.length - 1] ^= 1;
    expect(() => decryptSecret(flipped.toString("base64"), ctx)).toThrow();
  });

  it("builds AAD with workspace|connection|provider", () => {
    expect(buildAad(ctx).toString("utf8")).toBe("ws-demo|conn-apify|apify");
  });

  it("hashes and masks secrets safely", () => {
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(maskSecret("9abc")).toBe("••••••••9abc");
    expect(maskSecret(null)).toBe("••••••••");
  });
});
