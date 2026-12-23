import { pool } from "@/lib/db";
import { ONBOARDING_LIBRARY_PLATFORMS } from "@/lib/onboarding/constants";
import { relativeTime } from "@/lib/onboarding/format";
import type { LibraryCreatorItem } from "@/lib/onboarding/types";
import { OnboardingError } from "./errors";

export interface OnboardingLibraryQuery {
  q?: string;
  platform?: string;
}

function normalizePlatformFilter(raw: string | undefined): string | null {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value || value === "all") return null;
  if (!(ONBOARDING_LIBRARY_PLATFORMS as readonly string[]).includes(value)) {
    throw new OnboardingError(
      400,
      "INVALID_PLATFORM",
      `Invalid platform. Expected one of: ${ONBOARDING_LIBRARY_PLATFORMS.join(", ")}`,
    );
  }
  return value;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

interface LibraryRow {
  id: string;
  platform: string;
  handle: string;
  name: string;
  avatar_url: string | null;
  followers: number | string | null;
  public_post_count: number | string | null;
  contributor_count: number | string | null;
  actor: string | null;
  last_contributed_at: Date | string | null;
  created_at: Date | string | null;
}

function mapLibraryRow(row: LibraryRow, nowMs = Date.now()): LibraryCreatorItem {
  const dateValue = row.last_contributed_at ?? row.created_at;
  const updatedAt =
    dateValue instanceof Date
      ? dateValue.toISOString()
      : dateValue
        ? new Date(String(dateValue)).toISOString()
        : new Date(0).toISOString();
  return {
    id: row.id,
    platform: row.platform,
    handle: row.handle,
    name: row.name,
    avatarUrl: row.avatar_url,
    followers: Number(row.followers ?? 0),
    publicPostCount: Number(row.public_post_count ?? 0),
    contributorCount: Number(row.contributor_count ?? 0),
    actor: row.actor,
    updatedAt,
    updated: relativeTime(updatedAt, nowMs),
  };
}

export async function listOnboardingLibrary(
  query: OnboardingLibraryQuery = {},
): Promise<{ creators: LibraryCreatorItem[] }> {
  const platform = normalizePlatformFilter(query.platform);
  const q = (query.q ?? "").trim();
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (platform) {
    params.push(platform);
    conditions.push(`platform = $${params.length}`);
  }
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    const idx = params.length;
    conditions.push(
      `(name ilike $${idx} escape '\\' or handle ilike $${idx} escape '\\' or coalesce(actor, '') ilike $${idx} escape '\\' or platform ilike $${idx} escape '\\')`,
    );
  }

  const where = conditions.length ? `where ${conditions.join(" and ")}` : "";
  const res = await pool.query<LibraryRow>(
    `select id, platform, handle, name, avatar_url, followers, public_post_count,
            contributor_count, actor, last_contributed_at, created_at
       from library_creators
       ${where}
      order by id asc
      limit 200`,
    params,
  );
  const nowMs = Date.now();
  return { creators: res.rows.map((row) => mapLibraryRow(row, nowMs)) };
}

export async function listAllOnboardingLibraryCreators(): Promise<LibraryCreatorItem[]> {
  const res = await pool.query<LibraryRow>(
    `select id, platform, handle, name, avatar_url, followers, public_post_count,
            contributor_count, actor, last_contributed_at, created_at
       from library_creators
      order by id asc
      limit 500`,
  );
  const nowMs = Date.now();
  return res.rows.map((row) => mapLibraryRow(row, nowMs));
}
