import { describe, expect, it, vi } from "vitest";
import {
  fetchYouTubeChannelMetadata,
  isPrivateOrReservedIp,
  isYouTubeConsentPage,
  parseYouTubeChannelMetadata,
  resolveYouTubeMetadataUrl,
  validateYouTubeChannelUrl,
} from "@/lib/creators/youtube-metadata";

const HANDLE_HTML = `<!doctype html>
<html>
  <head>
    <title>Systems With Sam - YouTube</title>
    <meta property="og:title" content="Systems With Sam - YouTube">
    <meta property="og:image" content="https://yt3.googleusercontent.com/abc=s900-c-k-c0x00ffffff-no-rj">
    <meta property="og:description" content="Practical systems for GTM teams.">
    <meta property="og:url" content="https://www.youtube.com/@systemswithsam">
    <meta itemprop="identifier" content="UCAbCdEfGhIjKlMnOpQrStUv">
    <link rel="canonical" href="https://www.youtube.com/@systemswithsam">
  </head>
  <body>
    <script>
      var ytInitialData = {"header":{"c4TabbedHeaderRenderer":{"channelId":"UCAbCdEfGhIjKlMnOpQrStUv","title":"Systems With Sam","vanityChannelUrl":"https:\\/\\/www.youtube.com\\/@systemswithsam","avatar":{"thumbnails":[{"url":"https:\\/\\/yt3.googleusercontent.com\\/abc=s900-c-k-c0x00ffffff-no-rj"}]},"subscriberCountText":{"simpleText":"12.4K subscribers"},"isVerified":true}}};
    </script>
  </body>
</html>`;

const CHANNEL_HTML = `<!doctype html>
<html>
  <head>
    <title>Acme Builders - YouTube</title>
    <meta content="Acme Builders - YouTube" property="og:title">
    <meta content="https://yt3.googleusercontent.com/acme-avatar?size=176&amp;quality=high" property="og:image">
    <meta name="description" content="Tools &amp; templates for modern GTM teams.">
    <link rel="canonical" href="https://www.youtube.com/channel/UC1234567890abcdefghijkl">
  </head>
  <body>
    <script>
      var ytInitialData = {"header":{"pageHeaderRenderer":{"metadata":{"contentMetadataViewModel":{"metadataRows":[{"metadataParts":[{"text":{"content":"1.7M subscribers"}}]}]}}},"channelMetadataRenderer":{"title":"Acme Builders","description":"Tools &amp; templates for modern GTM teams.","externalId":"UC1234567890abcdefghijkl","vanityChannelUrl":"https:\\/\\/www.youtube.com\\/@acmebuilders","avatar":{"thumbnails":[{"url":"https:\\/\\/yt3.googleusercontent.com\\/acme-avatar?size=176\\u0026quality=high"}]}}}};
    </script>
  </body>
</html>`;

const CONSENT_HTML = `<!doctype html>
<html>
  <head><title>Before you continue to YouTube</title></head>
  <body>
    <form action="https://consent.youtube.com/save" method="post">
      <button>Accept all</button>
    </form>
  </body>
</html>`;

describe("YouTube channel metadata parser", () => {
  it("extracts profile fields from an @handle channel page", () => {
    const meta = parseYouTubeChannelMetadata(HANDLE_HTML, {
      fallbackHandle: "systemswithsam",
      requestedUrl: "https://www.youtube.com/@systemswithsam",
    });
    expect(meta).toMatchObject({
      channelId: "UCAbCdEfGhIjKlMnOpQrStUv",
      handle: "systemswithsam",
      canonicalHandle: "systemswithsam",
      name: "Systems With Sam",
      displayName: "Systems With Sam",
      avatarUrl: "https://yt3.googleusercontent.com/abc=s900-c-k-c0x00ffffff-no-rj",
      bio: "Practical systems for GTM teams.",
      subscriberCount: 12400,
      verified: true,
      canonicalUrl: "https://www.youtube.com/@systemswithsam",
    });
  });

  it("extracts fields from a /channel/UC… page and decodes entities", () => {
    const meta = parseYouTubeChannelMetadata(CHANNEL_HTML, {
      fallbackHandle: "uc1234567890abcdefghijkl",
      requestedUrl: "https://www.youtube.com/channel/UC1234567890abcdefghijkl",
    });
    expect(meta).toMatchObject({
      channelId: "UC1234567890abcdefghijkl",
      handle: "acmebuilders",
      canonicalHandle: "acmebuilders",
      name: "Acme Builders",
      avatarUrl: "https://yt3.googleusercontent.com/acme-avatar?size=176&quality=high",
      bio: "Tools & templates for modern GTM teams.",
      subscriberCount: 1700000,
      canonicalUrl: "https://www.youtube.com/channel/UC1234567890abcdefghijkl",
    });
  });

  it("returns null for consent and empty pages", () => {
    expect(isYouTubeConsentPage(CONSENT_HTML)).toBe(true);
    expect(parseYouTubeChannelMetadata(CONSENT_HTML)).toBeNull();
    expect(parseYouTubeChannelMetadata("")).toBeNull();
    expect(parseYouTubeChannelMetadata("   \n\t")).toBeNull();
    expect(
      parseYouTubeChannelMetadata("<html><head><title>YouTube</title></head><body></body></html>"),
    ).toBeNull();
  });

  it("falls back to the requested handle when the page has partial metadata", () => {
    const meta = parseYouTubeChannelMetadata(
      `<html><head><meta property="og:title" content="Partial Channel - YouTube"></head><body></body></html>`,
      { fallbackHandle: "Partial_Channel", requestedUrl: "https://www.youtube.com/@Partial_Channel" },
    );
    expect(meta).toMatchObject({
      handle: "partial_channel",
      canonicalHandle: "partial_channel",
      name: "Partial Channel",
      channelId: null,
      subscriberCount: null,
      verified: false,
    });
  });
});

describe("YouTube URL validation and SSRF guard", () => {
  it("allows HTTPS YouTube and youtu.be URLs", () => {
    for (const input of [
      "https://www.youtube.com/@systemswithsam",
      "https://youtube.com/channel/UCAbCdEfGhIjKlMnOpQrStUv",
      "https://m.youtube.com/@systemswithsam/videos",
      "https://www.youtube.com/c/SystemsWithSam",
      "https://youtu.be/dQw4w9WgXcQ",
    ]) {
      const result = validateYouTubeChannelUrl(input);
      expect(result.ok, input).toBe(true);
    }
  });

  it("rejects non-allowlisted hosts, insecure schemes, userinfo, ports and IP literals", () => {
    for (const input of [
      "https://example.com/@systemswithsam",
      "https://youtube.com.evil.com/@systemswithsam",
      "https://evil-youtube.com/@systemswithsam",
      "http://www.youtube.com/@systemswithsam",
      "https://user:pass@www.youtube.com/@systemswithsam",
      "https://www.youtube.com:8443/@systemswithsam",
      "https://127.0.0.1/@systemswithsam",
      "https://[::1]/@systemswithsam",
      "javascript:alert(1)",
      "not a url",
      "",
    ]) {
      const result = validateYouTubeChannelUrl(input);
      expect(result.ok, input).toBe(false);
    }
  });

  it("classifies private, loopback and link-local addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(false);
    }
  });

  it("resolves numbered channel assets without lower-casing the channel id", () => {
    expect(resolveYouTubeMetadataUrl("https://www.youtube.com/channel/UCAbCdEfGhIjKlMnOpQrStUv/videos")).toBe(
      "https://www.youtube.com/channel/UCAbCdEfGhIjKlMnOpQrStUv",
    );
    expect(resolveYouTubeMetadataUrl("@SystemsWithSam")).toBe(
      "https://www.youtube.com/@SystemsWithSam",
    );
    expect(resolveYouTubeMetadataUrl("UCAbCdEfGhIjKlMnOpQrStUv")).toBe(
      "https://www.youtube.com/channel/UCAbCdEfGhIjKlMnOpQrStUv",
    );
    expect(resolveYouTubeMetadataUrl("https://www.youtube.com/watch?v=abc")).toBeNull();
    expect(resolveYouTubeMetadataUrl("https://youtu.be/abc")).toBeNull();
  });

  it("follows allowlisted redirects only and blocks private/metadata redirect targets", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } }),
      );
    const lookup = vi.fn(async () => ["8.8.8.8"]);
    const result = await fetchYouTubeChannelMetadata("https://www.youtube.com/@systemswithsam", {
      fetchImpl: fetchMock as unknown as typeof fetch,
      lookup,
      timeoutMs: 1000,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("REDIRECT_BLOCKED");
      expect(result.retryable).toBe(true);
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks hosts that resolve to private IPs before fetching", async () => {
    const fetchMock = vi.fn();
    const lookup = vi.fn(async () => ["10.0.0.5"]);
    const result = await fetchYouTubeChannelMetadata("https://www.youtube.com/@systemswithsam", {
      fetchImpl: fetchMock as unknown as typeof fetch,
      lookup,
      timeoutMs: 1000,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("BLOCKED_IP");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches and parses a public channel page with mocked network", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(HANDLE_HTML, { status: 200, headers: { "content-type": "text/html" } }),
    );
    const lookup = vi.fn(async () => ["142.250.190.46"]);
    const result = await fetchYouTubeChannelMetadata("https://www.youtube.com/@systemswithsam", {
      fetchImpl: fetchMock as unknown as typeof fetch,
      lookup,
      timeoutMs: 1000,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.metadata.channelId).toBe("UCAbCdEfGhIjKlMnOpQrStUv");
      expect(result.metadata.name).toBe("Systems With Sam");
      expect(result.metadata.subscriberCount).toBe(12400);
    }
  });

  it("reports consent pages and rate limits as retryable failures", async () => {
    const lookup = vi.fn(async () => ["142.250.190.46"]);
    const consentFetch = vi.fn(async () => new Response(CONSENT_HTML, { status: 200 }));
    const consent = await fetchYouTubeChannelMetadata("https://www.youtube.com/@systemswithsam", {
      fetchImpl: consentFetch as unknown as typeof fetch,
      lookup,
      timeoutMs: 1000,
    });
    expect(consent.ok).toBe(false);
    if (!consent.ok) {
      expect(consent.code).toBe("CONSENT");
      expect(consent.retryable).toBe(true);
    }

    const rateFetch = vi.fn(async () => new Response("Too many requests", { status: 429 }));
    const rate = await fetchYouTubeChannelMetadata("https://www.youtube.com/@systemswithsam", {
      fetchImpl: rateFetch as unknown as typeof fetch,
      lookup,
      timeoutMs: 1000,
    });
    expect(rate.ok).toBe(false);
    if (!rate.ok) {
      expect(rate.code).toBe("RATE_LIMITED");
      expect(rate.retryable).toBe(true);
    }
  });

  it("caps response body size and aborts on timeout", async () => {
    const lookup = vi.fn(async () => ["142.250.190.46"]);
    const largeFetch = vi.fn(
      async () => new Response("x".repeat(2048), { status: 200 }),
    );
    const large = await fetchYouTubeChannelMetadata("https://www.youtube.com/@systemswithsam", {
      fetchImpl: largeFetch as unknown as typeof fetch,
      lookup,
      timeoutMs: 1000,
      maxBytes: 512,
    });
    expect(large.ok).toBe(false);
    if (!large.ok) expect(large.code).toBe("RESPONSE_TOO_LARGE");

    const slowFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
          });
        }),
    );
    const timeout = await fetchYouTubeChannelMetadata("https://www.youtube.com/@systemswithsam", {
      fetchImpl: slowFetch as unknown as typeof fetch,
      lookup,
      timeoutMs: 20,
    });
    expect(timeout.ok).toBe(false);
    if (!timeout.ok) expect(timeout.code).toBe("TIMEOUT");
  });
});
