export type MetadataStatus = "synced" | "pending" | "none";

export interface MetadataState {
  status: "synced" | "pending";
  error: string | null;
  code: string | null;
  checkedAt: string | null;
  handle: string | null;
  channelId: string | null;
  retryable: boolean;
}

export interface MetadataView {
  status: MetadataStatus;
  pending: boolean;
  error: string | null;
  code: string | null;
  checkedAt: string | null;
}

export function createMetadataState(input: {
  status: "synced" | "pending";
  error?: string | null;
  code?: string | null;
  checkedAt?: string | null;
  handle?: string | null;
  channelId?: string | null;
  retryable?: boolean;
}): MetadataState {
  return {
    status: input.status,
    error: input.error ?? null,
    code: input.code ?? null,
    checkedAt: input.checkedAt ?? null,
    handle: input.handle ?? null,
    channelId: input.channelId ?? null,
    retryable: input.retryable ?? input.status === "pending",
  };
}

export function readMetadataState(
  raw: unknown,
  platform?: string | null,
): MetadataView {
  const record =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  const candidate = record?.metadata;
  if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
    const meta = candidate as Record<string, unknown>;
    const status = meta.status === "synced" ? "synced" : "pending";
    const error = typeof meta.error === "string" && meta.error.trim() ? meta.error.trim() : null;
    const code = typeof meta.code === "string" && meta.code.trim() ? meta.code.trim() : null;
    const checkedAt =
      typeof meta.checkedAt === "string" && meta.checkedAt.trim() ? meta.checkedAt.trim() : null;
    return {
      status,
      pending: status !== "synced",
      error,
      code,
      checkedAt,
    };
  }
  if (platform === "youtube") {
    return { status: "pending", pending: true, error: null, code: null, checkedAt: null };
  }
  return { status: "none", pending: false, error: null, code: null, checkedAt: null };
}

export function mergeMetadataState(
  raw: unknown,
  state: MetadataState,
): Record<string, unknown> {
  const base =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? { ...(raw as Record<string, unknown>) }
      : {};
  return { ...base, metadata: { ...state } };
}
