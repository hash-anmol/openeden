import { createHmac, timingSafeEqual } from "node:crypto";

export const OPENBOT_SIGNATURE_PREFIX = "sha256=";
export const OPENBOT_REPLAY_WINDOW_SECONDS = 300;
export const OPENBOT_HEADER_TIMESTAMP = "x-openbot-timestamp";
export const OPENBOT_HEADER_DELIVERY_ID = "x-openbot-delivery-id";
export const OPENBOT_HEADER_SIGNATURE = "x-openbot-signature";

const DELIVERY_ID_PATTERN = /^[\x21-\x7e]{1,200}$/;
const SIGNATURE_PATTERN = /^sha256=[0-9a-f]{64}$/;

export interface OpenBotSignInput {
  secret: string;
  timestamp: string | number;
  deliveryId: string;
  rawBody: string;
}

export function openBotSignaturePayload(input: Pick<OpenBotSignInput, "timestamp" | "deliveryId" | "rawBody">): string {
  return `${input.timestamp}.${input.deliveryId}.${input.rawBody}`;
}

export function signOpenBotPayload(input: OpenBotSignInput): string {
  const digest = createHmac("sha256", input.secret)
    .update(openBotSignaturePayload(input), "utf8")
    .digest("hex");
  return `${OPENBOT_SIGNATURE_PREFIX}${digest}`;
}

export function verifyOpenBotSignature(
  input: OpenBotSignInput & { signature: string },
): boolean {
  if (typeof input.signature !== "string" || !SIGNATURE_PATTERN.test(input.signature)) {
    return false;
  }
  const expected = signOpenBotPayload(input);
  const expectedBuffer = Buffer.from(expected, "utf8");
  const providedBuffer = Buffer.from(input.signature, "utf8");
  if (expectedBuffer.length !== providedBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, providedBuffer);
}

export function isValidOpenBotDeliveryId(value: string | null | undefined): value is string {
  return typeof value === "string" && DELIVERY_ID_PATTERN.test(value);
}

export interface OpenBotHeaderResult {
  timestamp: string;
  timestampSeconds: number;
  deliveryId: string;
  signature: string;
}

export function readOpenBotHeaders(headers: Headers): { ok: true; data: OpenBotHeaderResult } | { ok: false; error: string } {
  const timestamp = headers.get(OPENBOT_HEADER_TIMESTAMP)?.trim() ?? "";
  const deliveryId = headers.get(OPENBOT_HEADER_DELIVERY_ID)?.trim() ?? "";
  const signature = headers.get(OPENBOT_HEADER_SIGNATURE)?.trim() ?? "";
  if (!/^\d{1,12}$/.test(timestamp)) {
    return { ok: false, error: "Missing or invalid X-OpenBot-Timestamp header." };
  }
  if (!isValidOpenBotDeliveryId(deliveryId)) {
    return { ok: false, error: "Missing or invalid X-OpenBot-Delivery-Id header." };
  }
  if (!SIGNATURE_PATTERN.test(signature)) {
    return { ok: false, error: "Missing or invalid X-OpenBot-Signature header." };
  }
  return {
    ok: true,
    data: {
      timestamp,
      timestampSeconds: Number(timestamp),
      deliveryId,
      signature,
    },
  };
}

export function validateOpenBotTimestamp(
  timestampSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
  windowSeconds = OPENBOT_REPLAY_WINDOW_SECONDS,
): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(timestampSeconds)) {
    return { ok: false, error: "Invalid timestamp." };
  }
  if (Math.abs(nowSeconds - timestampSeconds) > windowSeconds) {
    return {
      ok: false,
      error: `Timestamp is outside the allowed ±${windowSeconds} second replay window.`,
    };
  }
  return { ok: true };
}

export function buildOpenBotHeaders(input: {
  secret: string;
  deliveryId: string;
  rawBody: string;
  timestamp?: string | number;
}): Record<string, string> {
  const timestamp = String(input.timestamp ?? Math.floor(Date.now() / 1000));
  return {
    "Content-Type": "application/json",
    "X-OpenBot-Timestamp": timestamp,
    "X-OpenBot-Delivery-Id": input.deliveryId,
    "X-OpenBot-Signature": signOpenBotPayload({
      secret: input.secret,
      timestamp,
      deliveryId: input.deliveryId,
      rawBody: input.rawBody,
    }),
  };
}
