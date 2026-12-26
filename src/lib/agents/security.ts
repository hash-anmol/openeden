function parseIpv4(value: string): [number, number, number, number] | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return null;
    numbers.push(num);
  }
  return [numbers[0], numbers[1], numbers[2], numbers[3]];
}

function isBlockedIpv4(ip: [number, number, number, number]): boolean {
  const [a, b, c] = ip;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6(host: string): number[] | null {
  let value = host.toLowerCase().split("%")[0];
  if (!value.includes(":")) return null;
  const lastColon = value.lastIndexOf(":");
  const tail = value.slice(lastColon + 1);
  if (tail.includes(".")) {
    const ipv4 = parseIpv4(tail);
    if (!ipv4) return null;
    const high = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const low = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    value = `${value.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  let groups: string[];
  if (halves.length === 2) {
    const left = halves[0] ? halves[0].split(":") : [];
    const right = halves[1] ? halves[1].split(":") : [];
    if (left.length + right.length >= 8) return null;
    groups = [
      ...left,
      ...Array.from({ length: 8 - left.length - right.length }, () => "0"),
      ...right,
    ];
  } else {
    groups = value.split(":");
  }
  if (groups.length !== 8) return null;
  const parsed: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    parsed.push(parseInt(group, 16));
  }
  return parsed;
}

function isBlockedIpv6(host: string): boolean {
  const groups = parseIpv6(host);
  if (!groups) return false;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  if (groups.every((group) => group === 0)) return true;
  if (groups.slice(0, 7).every((group) => group === 0) && g7 === 1) return true;
  if ((g0 & 0xfe00) === 0xfc00) return true;
  if ((g0 & 0xffc0) === 0xfe80) return true;
  if ((g0 & 0xff00) === 0xff00) return true;
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isBlockedIpv4([(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]);
  }
  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "instance-data",
  "instance-data.ec2.internal",
]);

export function isAllowPrivateWebhooksEnabled(): boolean {
  const value = (process.env.OPENEDEN_ALLOW_PRIVATE_WEBHOOKS ?? "").trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

export function isPrivateOrLocalHost(hostname: string): boolean {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  host = host.replace(/\.+$/, "");
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain")
  ) {
    return true;
  }
  const ipv4 = parseIpv4(host);
  if (ipv4) return isBlockedIpv4(ipv4);
  if (host.includes(":")) return isBlockedIpv6(host);
  return false;
}

export interface EndpointValidationOptions {
  allowPrivate?: boolean;
}

export type EndpointValidationResult =
  | { ok: true; url: URL }
  | { ok: false; code: "INVALID_URL" | "UNSAFE_ENDPOINT"; error: string };

export function validateAgentEndpointUrl(
  raw: string,
  options: EndpointValidationOptions = {},
): EndpointValidationResult {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value || value.length > 2048) {
    return { ok: false, code: "INVALID_URL", error: "Enter a valid endpoint URL." };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, code: "INVALID_URL", error: "Enter a valid endpoint URL." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, code: "INVALID_URL", error: "Endpoint URL must use http or https." };
  }
  if (url.username || url.password) {
    return {
      ok: false,
      code: "INVALID_URL",
      error: "Endpoint URL cannot include embedded credentials.",
    };
  }
  const allowPrivate = options.allowPrivate ?? isAllowPrivateWebhooksEnabled();
  if (!allowPrivate && isPrivateOrLocalHost(url.hostname)) {
    return {
      ok: false,
      code: "UNSAFE_ENDPOINT",
      error:
        "Private, loopback, link-local and metadata endpoints are blocked. Set OPENEDEN_ALLOW_PRIVATE_WEBHOOKS=1 to allow self-hosted endpoints.",
    };
  }
  return { ok: true, url };
}
