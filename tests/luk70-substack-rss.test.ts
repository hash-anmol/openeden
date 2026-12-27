import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";

const envState = vi.hoisted(() => ({ demoMode: false }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, isDemoMode: () => envState.demoMode };
});

import { env } from "@/lib/env";
import { pool } from "@/lib/db";
import { PLATFORMS, PLATFORM_ORDER } from "@/lib/adapters/registry";
import { detectPlatformFromInput, normalizeCreatorHandle, normalizePlatform } from "@/lib/creators/handle";
import {
  extractRssAlternateLink,
  parseSubstackInput,
  substackFeedUrlForHandle,
} from "@/lib/substack/url";
import {
  buildDemoSubstackFeed,
  estimateReadingTimeMinutes,
  parseSubstackRssFeed,
  sanitizeHtmlToText,
} from "@/lib/substack/rss";
import {
  fetchSubstackFeed,
  resolveSubstackFeed,
  validateSubstackFeedUrl,
} from "@/lib/substack/feed";
import { buildRunPlan, estimatePlatformReserveUsd } from "@/lib/scraping/run-plan";
import { createCreatorForWorkspace } from "@/server/creators/service";
import { createRunForWorkspace } from "@/server/scraping/run-service";
import { processScrapeRun } from "@/server/jobs/scrape-processor";
import { ingestSubstackTarget } from "@/server/substack/rss";
import { upsertNormalizedItems } from "@/server/scraping/post-upsert";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query(
    "select feed_url, feed_etag, feed_last_modified from creator_platform_accounts limit 0",
  );
  await probe.query("select skipped_duplicates, cost_usd from scrape_runs limit 0");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = randomUUID().slice(0, 8);
const prefix = `luk70-${suffix}`;
const cleanupWorkspaces = new Set<string>();
const cleanupUsers = new Set<string>();
const cleanupCreators = new Set<string>();

const publicLookup = async (): Promise<string[]> => ["93.184.216.34"];

function rssFixture(handle: string, items?: string[]): string {
  const itemXml =
    items?.join("\n") ??
    `
  <item>
    <title>Long-form writing that compounds</title>
    <link>https://${handle}.substack.com/p/compounding-essays?utm_source=rss&amp;utm_medium=feed</link>
    <guid isPermaLink="false">${handle}-article-1</guid>
    <pubDate>Mon, 21 Dec 2026 09:00:00 GMT</pubDate>
    <dc:creator>Maya Chen</dc:creator>
    <description><![CDATA[<p onerror="alert(1)">A crisp subtitle about distribution.</p><script>alert('xss')</script>]]></description>
    <content:encoded><![CDATA[<div><script>window.__xss=1</script><p>First paragraph with useful ideas about newsletters and durable distribution.</p><img src="https://cdn.substack.com/image/fetch/inline.jpg" onerror="alert(2)" /><p>Second paragraph with more detail for readers who want depth.</p></div>]]></content:encoded>
    <enclosure url="https://cdn.substack.com/image/enclosure.jpg" type="image/jpeg" length="12345"/>
  </item>
  <item>
    <title>Systems for a weekly cadence</title>
    <link>https://${handle}.substack.com/p/weekly-cadence</link>
    <guid>${handle}-article-2</guid>
    <pubDate>Sun, 20 Dec 2026 09:00:00 GMT</pubDate>
    <dc:creator>Maya Chen</dc:creator>
    <description>Practical cadence notes for newsletter teams.</description>
    <content:encoded><![CDATA[<p>Weekly publishing becomes easier when the research habit is separate from the writing habit.</p>]]></content:encoded>
    <media:content url="https://cdn.substack.com/image/media.jpg" medium="image" />
  </item>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
<channel>
  <title>Practical GTM</title>
  <link>https://${handle}.substack.com</link>
  <description>Essays on distribution and newsletters</description>
  ${itemXml}
</channel>
</rss>`;
}

function htmlResponse(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

async function insertWorkspace(options: { demoMode?: boolean } = {}) {
  const idSuffix = randomUUID().slice(0, 8);
  const workspaceId = `ws-${prefix}-${idSuffix}`;
  const userId = `usr-${prefix}-${idSuffix}`;
  cleanupWorkspaces.add(workspaceId);
  cleanupUsers.add(userId);
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'LUK70 Test', $2, true, 'admin', now(), now())`,
    [userId, `${prefix}-${idSuffix}@openeden.test`],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, 'LUK70 Test', $2, $3, true, now(), now())`,
    [workspaceId, `${prefix}-${idSuffix}`, userId],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, demo_mode,
        contributor_opt_in, actor_choices, created_at, updated_at)
     values ($1, 'UTC', '06:00', 50, '5', $2, false, '{}'::jsonb, now(), now())`,
    [workspaceId, options.demoMode ?? false],
  );
  return { workspaceId, userId };
}

async function cleanup() {
  if (cleanupCreators.size) {
    const creatorIds = Array.from(cleanupCreators);
    const accounts = await pool.query(
      "select id from creator_platform_accounts where creator_id = any($1::text[])",
      [creatorIds],
    );
    const accountIds = accounts.rows.map((row) => String(row.id));
    if (accountIds.length) {
      await pool.query("delete from posts where account_id = any($1::text[])", [accountIds]);
    }
    await pool.query("delete from posts where creator_id = any($1::text[])", [creatorIds]);
    await pool.query("delete from creators where id = any($1::text[])", [creatorIds]);
    cleanupCreators.clear();
  }
  for (const workspaceId of cleanupWorkspaces) {
    await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
    await pool.query("delete from scrape_runs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from scrape_jobs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from tracking_configs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspaces where id = $1", [workspaceId]);
  }
  cleanupWorkspaces.clear();
  for (const userId of cleanupUsers) {
    await pool.query("delete from users where id = $1", [userId]);
  }
  cleanupUsers.clear();
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await pool.end().catch(() => {});
});

describe("LUK-70 Substack platform URL detection and SSRF guard", () => {
  it("registers Substack as a free RSS platform without TikTok or Threads", () => {
    expect(PLATFORM_ORDER).toContain("substack");
    expect(PLATFORM_ORDER).not.toContain("tiktok");
    expect(PLATFORM_ORDER).not.toContain("threads");
    expect(PLATFORMS.substack).toMatchObject({
      key: "substack",
      name: "Substack",
      actor: "rss",
      price: "$0",
    });
    expect(PLATFORMS.substack.note.toLowerCase()).toContain("no api key");
    expect(PLATFORMS.substack.note).toContain("$0");
    expect(normalizePlatform("substack")).toBe("substack");
    expect(normalizePlatform("tiktok")).toBeNull();
    expect(normalizePlatform("threads")).toBeNull();
  });

  it("auto-detects publication URLs, feed URLs, post URLs, query params and substack.com/@handle", () => {
    for (const input of [
      "https://practical.substack.com",
      "https://practical.substack.com/",
      "https://practical.substack.com/feed",
      "https://practical.substack.com/p/some-post?utm_source=web",
      "practical.substack.com/p/some-post",
    ]) {
      expect(detectPlatformFromInput(input)).toBe("substack");
    }
    expect(detectPlatformFromInput("https://substack.com/@writer")).toBe("substack");

    const pub = normalizeCreatorHandle("substack", "https://practical.substack.com/p/post/?utm_source=x");
    expect(pub).toMatchObject({
      ok: true,
      platform: "substack",
      handle: "practical",
      profileUrl: "https://practical.substack.com",
    });

    const profile = normalizeCreatorHandle("substack", "https://substack.com/@MayaWrites?tab=posts");
    expect(profile).toMatchObject({
      ok: true,
      platform: "substack",
      handle: "mayawrites",
      profileUrl: "https://substack.com/@mayawrites",
    });
    expect(substackFeedUrlForHandle("practical")).toBe("https://practical.substack.com/feed");

    const custom = normalizeCreatorHandle("substack", "https://newsletter.example.com/p/hello");
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.platform).toBe("substack");
      expect(custom.handle).toBe("newsletter.example.com");
      expect(custom.profileUrl).toBe("https://newsletter.example.com");
    }
  });

  it("rejects loopback, metadata and private RFC1918 URLs with actionable errors", () => {
    for (const input of [
      "https://127.0.0.1/feed",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5/feed",
      "https://172.16.10.1/feed",
      "https://192.168.1.12/feed",
      "http://[::1]/feed",
      "http://localhost:8080/feed",
    ]) {
      const parsed = parseSubstackInput(input);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error).toMatch(/blocked|public hostname|private/i);
      }
      expect(detectPlatformFromInput(input)).toBeNull();
      const normalized = normalizeCreatorHandle("substack", input);
      expect(normalized.ok).toBe(false);
    }
  });

  it("rejects unsafe URL forms and non-public hosts", () => {
    expect(parseSubstackInput("javascript:alert(1)").ok).toBe(false);
    expect(parseSubstackInput("ftp://practical.substack.com/feed").ok).toBe(false);
    expect(parseSubstackInput("https://user:pass@practical.substack.com/feed").ok).toBe(false);
    expect(parseSubstackInput("https://practical.substack.com:8443/feed").ok).toBe(false);
    expect(parseSubstackInput("https://www.substack.com/@writer").ok).toBe(true);
    expect(parseSubstackInput("https://www.substack.com/").ok).toBe(false);
    expect(validateSubstackFeedUrl("http://practical.substack.com/feed").ok).toBe(false);
    expect(validateSubstackFeedUrl("https://127.0.0.1/feed").ok).toBe(false);
  });

  it("discovers custom-domain RSS alternate links and falls back to /feed", async () => {
    expect(
      extractRssAlternateLink(
        '<html><head><link rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml?x=1&amp;y=2"></head></html>',
        "https://newsletter.example.com",
      ),
    ).toBe("https://newsletter.example.com/feed.xml?x=1&y=2");

    const discovered = await resolveSubstackFeed("https://newsletter.example.com", {
      lookup: publicLookup,
      fetchImpl: async () =>
        htmlResponse(
          '<html><head><title>Newsletter</title><link rel="alternate" type="application/rss+xml" href="https://newsletter.example.com/rss"></head></html>',
        ),
    });
    expect(discovered).toMatchObject({
      ok: true,
      handle: "newsletter.example.com",
      feedUrl: "https://newsletter.example.com/rss",
    });

    const fallback = await resolveSubstackFeed("https://newsletter.example.com", {
      lookup: publicLookup,
      fetchImpl: async () => htmlResponse("<html><head><title>Newsletter</title></head></html>"),
    });
    expect(fallback).toMatchObject({
      ok: true,
      feedUrl: "https://newsletter.example.com/feed",
    });

    const profile = await resolveSubstackFeed("https://substack.com/@MayaWrites", {
      lookup: publicLookup,
      fetchImpl: async () =>
        htmlResponse(
          '<link rel="alternate" type="application/rss+xml" href="https://mayawrites.substack.com/feed">',
        ),
    });
    expect(profile).toMatchObject({
      ok: true,
      handle: "mayawrites",
      feedUrl: "https://mayawrites.substack.com/feed",
    });
  });

  it("blocks DNS lookups resolving to private or metadata IPs during discovery", async () => {
    const blocked = await resolveSubstackFeed("https://newsletter.example.com", {
      lookup: async () => ["10.0.0.7"],
      fetchImpl: async () => {
        throw new Error("fetch should not be called for a blocked host");
      },
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.code).toBe("BLOCKED_IP");
      expect(blocked.error).toMatch(/private|loopback|link-local/i);
    }
  });
});

describe("LUK-70 Substack RSS parser and conditional GET", () => {
  it("parses article metadata, sanitizes untrusted HTML and extracts safe covers", () => {
    const feed = parseSubstackRssFeed(rssFixture("practical"), {
      feedUrl: "https://practical.substack.com/feed",
    });
    expect(feed.title).toBe("Practical GTM");
    expect(feed.articles).toHaveLength(2);
    const first = feed.articles[0];
    expect(first).toMatchObject({
      guid: "practical-article-1",
      title: "Long-form writing that compounds",
      url: "https://practical.substack.com/p/compounding-essays",
      author: "Maya Chen",
      imageUrl: "https://cdn.substack.com/image/enclosure.jpg",
      postedAt: "2026-12-21T09:00:00.000Z",
    });
    expect(first.subtitle).toBe("A crisp subtitle about distribution.");
    expect(first.excerpt).toContain("First paragraph with useful ideas");
    expect(first.readerText).toContain("Second paragraph with more detail");
    expect(first.readingTimeMinutes).toBeGreaterThanOrEqual(1);
    for (const field of [first.subtitle, first.excerpt, first.readerText]) {
      expect(field).not.toMatch(/<script/i);
      expect(field).not.toMatch(/onerror/i);
      expect(field).not.toMatch(/alert\(/i);
      expect(field).not.toMatch(/window\.__xss/);
    }
    expect(feed.articles[1].imageUrl).toBe("https://cdn.substack.com/image/media.jpg");
    expect(sanitizeHtmlToText('<img src=x onerror="alert(1)"><p>Safe <b>text</b></p>')).toBe(
      "Safe text",
    );
    expect(estimateReadingTimeMinutes("")).toBe(1);
    expect(estimateReadingTimeMinutes(Array.from({ length: 200 }, () => "word").join(" "))).toBe(1);
    expect(estimateReadingTimeMinutes(Array.from({ length: 201 }, () => "word").join(" "))).toBe(2);
  });

  it("rejects unsafe XML declarations without expanding entities", () => {
    const unsafe = `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss><channel><item><title>&xxe;</title><guid>x</guid><pubDate>Mon, 21 Dec 2026 09:00:00 GMT</pubDate></item></channel></rss>`;
    expect(parseSubstackRssFeed(unsafe).articles).toHaveLength(0);
  });

  it("skips unsafe covers such as javascript and non-https images", () => {
    const xml = rssFixture("practical", [
      `<item><title>Unsafe cover</title><link>https://practical.substack.com/p/unsafe</link><guid>unsafe-1</guid><pubDate>Mon, 21 Dec 2026 09:00:00 GMT</pubDate><description><![CDATA[<img src="javascript:alert(1)"><img src="http://cdn.substack.com/image.jpg">]]></description></item>`,
    ]);
    const feed = parseSubstackRssFeed(xml, { feedUrl: "https://practical.substack.com/feed" });
    expect(feed.articles).toHaveLength(1);
    expect(feed.articles[0].imageUrl).toBeNull();
  });

  it("supports conditional GET with ETag / Last-Modified and handles 304 Not Modified", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(input), headers });
      if (calls.length === 1) {
        return new Response(rssFixture("practical"), {
          status: 200,
          headers: {
            "content-type": "application/rss+xml",
            etag: '"feed-v1"',
            "last-modified": "Mon, 21 Dec 2026 10:00:00 GMT",
          },
        });
      }
      return new Response(null, { status: 304, headers: { etag: '"feed-v1"' } });
    };

    const first = await fetchSubstackFeed({
      feedUrl: "https://practical.substack.com/feed",
      fetchImpl,
      lookup: publicLookup,
    });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.notModified).toBe(false);
      expect(first.etag).toBe('"feed-v1"');
      expect(first.lastModified).toBe("Mon, 21 Dec 2026 10:00:00 GMT");
      expect(first.entries).toHaveLength(2);
    }

    const second = await fetchSubstackFeed({
      feedUrl: "https://practical.substack.com/feed",
      etag: '"feed-v1"',
      lastModified: "Mon, 21 Dec 2026 10:00:00 GMT",
      fetchImpl,
      lookup: publicLookup,
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.notModified).toBe(true);
      expect(second.entries).toHaveLength(0);
    }
    expect(calls).toHaveLength(2);
    expect(calls[1].headers["If-None-Match"]).toBe('"feed-v1"');
    expect(calls[1].headers["If-Modified-Since"]).toBe("Mon, 21 Dec 2026 10:00:00 GMT");
  });

  it("blocks feed fetches resolving to private IPs and unsafe XML", async () => {
    const blocked = await fetchSubstackFeed({
      feedUrl: "https://practical.substack.com/feed",
      lookup: async () => ["169.254.169.254"],
      fetchImpl: async () => {
        throw new Error("should not fetch");
      },
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe("BLOCKED_IP");

    const unsafe = await fetchSubstackFeed({
      feedUrl: "https://practical.substack.com/feed",
      lookup: publicLookup,
      fetchImpl: async () =>
        new Response('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><rss/>', {
          status: 200,
        }),
    });
    expect(unsafe.ok).toBe(false);
    if (!unsafe.ok) expect(unsafe.code).toBe("UNSAFE_XML");
  });

  it("builds deterministic demo fixtures and estimates $0 Apify cost", () => {
    const now = new Date("2026-12-27T00:00:00.000Z");
    const first = buildDemoSubstackFeed({ handle: "demo", name: "Demo Letter", now });
    const second = buildDemoSubstackFeed({ handle: "demo", name: "Demo Letter", now });
    expect(first).toEqual(second);
    expect(first.articles.length).toBeGreaterThan(0);
    expect(first.articles[0].guid).toBe("substack-demo-demo-1");
    expect(first.articles[0].url).toBe("https://demo.substack.com/p/demo-article-1");
    expect(estimatePlatformReserveUsd("substack", [{ maxItems: 20 }])).toBe(0);
    expect(estimatePlatformReserveUsd("substack", 3, 20)).toBe(0);
    const plan = buildRunPlan({
      configs: [
        {
          configId: "tc-substack",
          accountId: "acc-substack",
          creatorId: "cr-substack",
          platform: "substack",
          handle: "practical",
          name: "Practical GTM",
          followers: 0,
          medianViews: null,
          maxItems: 20,
          enabled: true,
        },
      ],
      overrides: {},
    });
    expect(plan.platforms).toHaveLength(1);
    expect(plan.platforms[0].platform).toBe("substack");
    expect(plan.platforms[0].actor).toBe("rss");
    expect(plan.reserveUsd).toBe(0);
  });
});

describe.skipIf(!dbAvailable)("LUK-70 Substack free RSS DB ingestion", () => {
  async function createSubstackCreator(
    workspaceId: string,
    handle: string,
    options: { autoScrape?: boolean; profileUrl?: string } = {},
  ) {
    const created = await createCreatorForWorkspace({
      workspaceId,
      platform: "substack",
      profileUrl: options.profileUrl ?? `https://${handle}.substack.com`,
      syncMetadata: false,
      autoScrape: options.autoScrape ?? false,
      track: true,
    });
    cleanupCreators.add(created.creator.id);
    return created;
  }

  it("ingests articles, sanitizes content, dedupes reruns and stores conditional GET metadata", async () => {
    const { workspaceId } = await insertWorkspace();
    const handle = `${prefix}-ingest`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
    const created = await createSubstackCreator(workspaceId, handle);
    expect(created.account.platform).toBe("substack");
    expect(created.account.feedUrl).toBe(`https://${handle}.substack.com/feed`);

    const xml = rssFixture(handle);
    let requestCount = 0;
    const fetchImpl = async () => {
      requestCount += 1;
      return new Response(xml, {
        status: 200,
        headers: {
          "content-type": "application/rss+xml",
          etag: '"substack-etag-1"',
          "last-modified": "Mon, 21 Dec 2026 10:00:00 GMT",
        },
      });
    };
    const now = new Date("2026-12-27T00:00:00.000Z");
    const result = await ingestSubstackTarget(
      {
        accountId: created.account.id,
        handle: created.account.handle,
        name: created.creator.name,
        profileUrl: created.account.profileUrl,
        maxItems: 20,
      },
      { now, fetchImpl, lookup: publicLookup },
    );
    expect(result.ok).toBe(true);
    expect(result.items).toHaveLength(2);
    expect(result.errors).toEqual([]);
    const item = result.items[0];
    expect(item.post.platform).toBe("substack");
    expect(item.post.platformPostId).toBe(`${handle}-article-1`);
    expect(item.post.title).toBe("Long-form writing that compounds");
    expect(item.post.url).toBe(`https://${handle}.substack.com/p/compounding-essays`);
    expect(item.post.thumbnailUrl).toBe("https://cdn.substack.com/image/enclosure.jpg");
    expect(item.post.media).toMatchObject({
      type: "image",
      src: "https://cdn.substack.com/image/enclosure.jpg",
    });
    expect(item.post.text).not.toMatch(/<script|onerror|alert\(/i);
    expect(item.metrics.views).toBeNull();
    expect(item.metrics.likes).toBeNull();

    const client = await pool.connect();
    try {
      await client.query("begin");
      const firstUpsert = await upsertNormalizedItems(client, {
        workspaceId,
        runId: `RUN-${prefix}-ingest-1`,
        items: result.items,
        now,
      });
      await client.query("commit");
      expect(firstUpsert.created).toBe(2);
    } finally {
      client.release();
    }

    const postsAfterFirst = await pool.query(
      "select id, platform_post_id, title, url, raw from posts where account_id = $1 order by platform_post_id",
      [created.account.id],
    );
    expect(postsAfterFirst.rows).toHaveLength(2);
    expect(postsAfterFirst.rows[0].title).toBe("Long-form writing that compounds");
    expect(postsAfterFirst.rows[0].raw.readerText).toContain("Second paragraph");
    const metricsAfterFirst = await pool.query(
      "select count(*)::int as n from post_metrics pm join posts p on p.id = pm.post_id where p.account_id = $1",
      [created.account.id],
    );
    expect(Number(metricsAfterFirst.rows[0].n)).toBe(2);

    const accountAfterFirst = await pool.query(
      "select feed_url, feed_etag, feed_last_modified, newest_post_at from creator_platform_accounts where id = $1",
      [created.account.id],
    );
    expect(accountAfterFirst.rows[0].feed_etag).toBe('"substack-etag-1"');
    expect(accountAfterFirst.rows[0].feed_last_modified).toBe("Mon, 21 Dec 2026 10:00:00 GMT");
    expect(new Date(accountAfterFirst.rows[0].newest_post_at).toISOString()).toBe(
      "2026-12-21T09:00:00.000Z",
    );

    const rerun = await ingestSubstackTarget(
      {
        accountId: created.account.id,
        handle: created.account.handle,
        name: created.creator.name,
        profileUrl: created.account.profileUrl,
        maxItems: 20,
      },
      { now: new Date("2026-12-27T01:00:00.000Z"), fetchImpl, lookup: publicLookup },
    );
    expect(rerun.ok).toBe(true);
    expect(rerun.items).toHaveLength(0);
    expect(rerun.skippedDuplicates).toBeGreaterThanOrEqual(2);

    const client2 = await pool.connect();
    try {
      await client2.query("begin");
      const secondUpsert = await upsertNormalizedItems(client2, {
        workspaceId,
        runId: `RUN-${prefix}-ingest-2`,
        items: result.items,
        now: new Date("2026-12-27T01:00:00.000Z"),
      });
      await client2.query("commit");
      expect(secondUpsert.skippedDuplicates).toBe(2);
      expect(secondUpsert.created).toBe(0);
    } finally {
      client2.release();
    }
    const countsAfterRerun = await pool.query(
      `select
         (select count(*)::int from posts where account_id = $1) as posts,
         (select count(*)::int from post_metrics pm join posts p on p.id = pm.post_id where p.account_id = $1) as metrics`,
      [created.account.id],
    );
    expect(Number(countsAfterRerun.rows[0].posts)).toBe(2);
    expect(Number(countsAfterRerun.rows[0].metrics)).toBe(2);

    let conditionalHeaders: Record<string, string> = {};
    const conditionalFetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      conditionalHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(null, { status: 304, headers: { etag: '"substack-etag-1"' } });
    };
    const notModified = await ingestSubstackTarget(
      {
        accountId: created.account.id,
        handle: created.account.handle,
        name: created.creator.name,
        profileUrl: created.account.profileUrl,
        maxItems: 20,
      },
      {
        now: new Date("2026-12-27T02:00:00.000Z"),
        fetchImpl: conditionalFetch,
        lookup: publicLookup,
      },
    );
    expect(notModified.ok).toBe(true);
    expect(notModified.notModified).toBe(true);
    expect(notModified.items).toHaveLength(0);
    expect(notModified.errors).toEqual([]);
    expect(conditionalHeaders["If-None-Match"]).toBe('"substack-etag-1"');
    expect(conditionalHeaders["If-Modified-Since"]).toBe("Mon, 21 Dec 2026 10:00:00 GMT");
    expect(requestCount).toBe(2);
  });

  it("skips items older than the stored newest_post_at watermark on incremental syncs", async () => {
    const { workspaceId } = await insertWorkspace();
    const handle = `${prefix}-wm`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
    const created = await createSubstackCreator(workspaceId, handle);
    const watermark = new Date("2026-12-25T00:00:00.000Z");
    await pool.query("update creator_platform_accounts set newest_post_at = $2 where id = $1", [
      created.account.id,
      watermark.toISOString(),
    ]);
    const xml = rssFixture(handle, [
      `<item><title>Old article</title><link>https://${handle}.substack.com/p/old</link><guid>${handle}-old</guid><pubDate>Mon, 21 Dec 2026 09:00:00 GMT</pubDate><description>Old excerpt</description></item>`,
      `<item><title>New article</title><link>https://${handle}.substack.com/p/new</link><guid>${handle}-new</guid><pubDate>Sat, 26 Dec 2026 09:00:00 GMT</pubDate><description>New excerpt</description></item>`,
    ]);
    const result = await ingestSubstackTarget(
      {
        accountId: created.account.id,
        handle: created.account.handle,
        name: created.creator.name,
        profileUrl: created.account.profileUrl,
        maxItems: 20,
      },
      {
        now: new Date("2026-12-27T00:00:00.000Z"),
        fetchImpl: async () => new Response(xml, { status: 200 }),
        lookup: publicLookup,
      },
    );
    expect(result.ok).toBe(true);
    expect(result.items.map((item) => item.post.platformPostId)).toEqual([`${handle}-new`]);
    expect(result.skippedDuplicates).toBe(1);
  });

  it("runs Substack end-to-end at $0 with no Apify key and records no positive spend", async () => {
    const { workspaceId } = await insertWorkspace();
    const handle = `${prefix}-run`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
    await createSubstackCreator(workspaceId, handle);
    const connectionsBefore = await pool.query(
      "select count(*)::int as n from provider_connections where workspace_id = $1 and provider = 'apify'",
      [workspaceId],
    );
    expect(Number(connectionsBefore.rows[0]?.n ?? 0)).toBe(0);

    const run = await createRunForWorkspace(
      {
        workspaceId,
        trigger: "manual",
        platforms: ["substack"],
        scrapeKind: "backfill",
      },
      { enqueueJob: async () => "job-luk70" },
    );
    expect(run.reservedUsd).toBe(0);
    expect(run.costUsd).toBe(0);

    const now = new Date("2026-12-27T00:00:00.000Z");
    const xml = rssFixture(handle);
    const result = await processScrapeRun(
      { workspaceId, runId: run.id },
      {
        now: () => now,
        skipReenqueue: true,
        substackLookup: publicLookup,
        substackFetch: async () => new Response(xml, { status: 200, headers: { etag: '"run-etag"' } }),
      },
    );
    expect(result.status).toBe("succeeded");
    expect(result.costUsd).toBe(0);
    expect(result.postsNew).toBe(2);

    const runRow = await pool.query(
      "select status, cost_usd, reserved_usd, posts_new, posts_by_platform from scrape_runs where id = $1",
      [run.id],
    );
    expect(runRow.rows[0].status).toBe("succeeded");
    expect(Number(runRow.rows[0].cost_usd)).toBe(0);
    expect(Number(runRow.rows[0].reserved_usd)).toBe(0);
    expect(Number(runRow.rows[0].posts_new)).toBe(2);
    expect(Number(runRow.rows[0].posts_by_platform.substack)).toBe(2);

    const spend = await pool.query(
      "select coalesce(sum(amount_usd), 0)::float8 as total, count(*)::int as rows from usage_events where workspace_id = $1",
      [workspaceId],
    );
    expect(Number(spend.rows[0].total)).toBe(0);
    expect(Number(spend.rows[0].rows)).toBe(0);

    const keyCheck = await pool.query(
      "select count(*)::int as n from provider_connections where workspace_id = $1 and provider = 'apify' and secret_ciphertext is not null",
      [workspaceId],
    );
    expect(Number(keyCheck.rows[0].n)).toBe(0);
  });

  it("uses deterministic demo fixtures without live fetch when demo mode is on", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const handle = `${prefix}-demo`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
    await createSubstackCreator(workspaceId, handle);
    const run = await createRunForWorkspace(
      {
        workspaceId,
        trigger: "manual",
        platforms: ["substack"],
        scrapeKind: "backfill",
      },
      { enqueueJob: async () => "job-luk70-demo" },
    );
    const result = await processScrapeRun(
      { workspaceId, runId: run.id },
      {
        now: () => new Date("2026-12-27T00:00:00.000Z"),
        skipReenqueue: true,
        substackFetch: async () => {
          throw new Error("demo mode must not call fetch");
        },
        substackLookup: async () => {
          throw new Error("demo mode must not resolve DNS");
        },
      },
    );
    expect(result.status).toBe("succeeded");
    expect(result.costUsd).toBe(0);
    expect(result.postsNew).toBeGreaterThan(0);
    const titles = await pool.query(
      "select title from posts where platform = 'substack' and title like 'The long-form distribution%' limit 2",
    );
    expect(titles.rows.length).toBeGreaterThan(0);
  });
});
