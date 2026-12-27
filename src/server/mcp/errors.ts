export type ToolErrorStatus =
  | "auth-expired"
  | "invalid"
  | "forbidden"
  | "not-found"
  | "conflict"
  | "rate-limited"
  | "unreachable";

const HTTP_STATUS_BY_TOOL_STATUS: Record<ToolErrorStatus, number> = {
  "auth-expired": 401,
  invalid: 400,
  forbidden: 403,
  "not-found": 404,
  conflict: 409,
  "rate-limited": 429,
  unreachable: 503,
};

export function httpStatusForToolStatus(status: ToolErrorStatus): number {
  return HTTP_STATUS_BY_TOOL_STATUS[status];
}

export class ToolError extends Error {
  readonly status: ToolErrorStatus;
  readonly httpStatus: number;

  constructor(status: ToolErrorStatus, message: string, httpStatus?: number) {
    super(message);
    this.name = "ToolError";
    this.status = status;
    this.httpStatus = httpStatus ?? httpStatusForToolStatus(status);
  }
}

export interface ToolFailureEnvelope {
  ok: false;
  status: ToolErrorStatus;
  message: string;
}

export interface ToolSuccessEnvelope {
  ok: true;
  [key: string]: unknown;
}

export type ToolEnvelope = ToolSuccessEnvelope | ToolFailureEnvelope;

function statusFromHttp(httpStatus: number): ToolErrorStatus {
  if (httpStatus === 401) return "auth-expired";
  if (httpStatus === 403) return "forbidden";
  if (httpStatus === 404) return "not-found";
  if (httpStatus === 409) return "conflict";
  if (httpStatus === 422) return "invalid";
  if (httpStatus === 429) return "rate-limited";
  if (httpStatus >= 500) return "unreachable";
  return "invalid";
}

export function normalizeToolError(error: unknown): {
  status: ToolErrorStatus;
  message: string;
  httpStatus: number;
} {
  if (error instanceof ToolError) {
    return { status: error.status, message: error.message, httpStatus: error.httpStatus };
  }
  if (error && typeof error === "object") {
    const record = error as { status?: unknown; httpStatus?: unknown; message?: unknown };
    const rawStatus =
      typeof record.status === "number"
        ? record.status
        : typeof record.httpStatus === "number"
          ? record.httpStatus
          : null;
    if (rawStatus !== null && Number.isFinite(rawStatus)) {
      const status = statusFromHttp(rawStatus);
      const message =
        typeof record.message === "string" && record.message.trim()
          ? record.message.trim()
          : "Tool execution failed.";
      return { status, message, httpStatus: rawStatus >= 400 ? rawStatus : httpStatusForToolStatus(status) };
    }
  }
  console.error("[mcp] unexpected tool error:", error instanceof Error ? error.name : "unknown");
  return {
    status: "unreachable",
    message: "Tool execution failed.",
    httpStatus: 503,
  };
}

export function toFailureEnvelope(error: unknown): {
  envelope: ToolFailureEnvelope;
  httpStatus: number;
} {
  const info = normalizeToolError(error);
  return {
    envelope: { ok: false, status: info.status, message: info.message },
    httpStatus: info.httpStatus,
  };
}

export function failureEnvelope(status: ToolErrorStatus, message: string): ToolFailureEnvelope {
  return { ok: false, status, message };
}
