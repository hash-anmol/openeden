import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db";
import { purgeStaleRawPayloads, retentionCutoff } from "@/server/jobs/raw-retention";

const suffix = randomUUID().slice(0, 8);
const oldPostId = `test-ret-${suffix}-old`;
const newPostId = `test-ret-${suffix}-new`;
const oldMetricId = `pm-${suffix}-old`;
const fixedNow = new Date("2026-12-24T12:00:00.000Z");

async function cleanup() {
  await pool.query("delete from posts where id = any($1::text[])", [[oldPostId, newPostId]]);
}

afterAll(async () => {
  await cleanup();
  try {
    await pool.end();
  } catch {
    // ignore
  }
});

describe("raw payload retention", () => {
  it("computes a 30-day cutoff", () => {
    const cutoff = retentionCutoff(30, fixedNow);
    expect(cutoff.toISOString()).toBe("2026-11-24T12:00:00.000Z");
  });

  it("nulls posts.raw for old posts while keeping posts and metrics for recent ones", async () => {
    await cleanup();
    await pool.query(
      `insert into posts
         (id, platform, platform_post_id, kind, text, posted_at, first_seen_at, last_seen_at, raw, origin, created_at)
       values
         ($1, 'x', $2, 'post', 'old post', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z', '{"legacy":true}'::jsonb, 'local', '2026-10-01T00:00:00Z'),
         ($3, 'x', $4, 'post', 'new post', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', '{"legacy":false}'::jsonb, 'local', '2026-12-20T00:00:00Z')`,
      [oldPostId, oldPostId, newPostId, newPostId],
    );
    await pool.query(
      `insert into post_metrics (id, post_id, captured_at, views, source)
       values ($1, $2, '2026-10-01T00:00:00Z', 123, 'seed')`,
      [oldMetricId, oldPostId],
    );

    const result = await purgeStaleRawPayloads({ days: 30, now: fixedNow });
    expect(result.days).toBe(30);
    expect(result.cutoff).toBe("2026-11-24T12:00:00.000Z");
    expect(result.cleared).toBeGreaterThanOrEqual(1);

    const rows = await pool.query(
      "select id, raw, views from posts where id = any($1::text[]) order by id",
      [[oldPostId, newPostId]],
    );
    const byId = new Map(rows.rows.map((r) => [String(r.id), r]));
    expect(byId.get(oldPostId)?.raw).toBeNull();
    expect(byId.get(newPostId)?.raw).toEqual({ legacy: false });
    expect(byId.get(oldPostId)?.views ?? 0).toBe(0);

    const metric = await pool.query("select id from post_metrics where id = $1", [oldMetricId]);
    expect(metric.rows).toHaveLength(1);

    // A second run clears nothing for these rows.
    const again = await purgeStaleRawPayloads({ days: 30, now: fixedNow });
    expect(again.cleared).toBe(0);
  });

  it("keeps recent raw payloads intact", async () => {
    const rows = await pool.query("select raw from posts where id = $1", [newPostId]);
    expect(rows.rows[0]?.raw).toEqual({ legacy: false });
  });
});
