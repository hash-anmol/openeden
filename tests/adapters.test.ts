import { describe, expect, it } from "vitest";
import { DEFAULT_LIBRARY_CREATORS, getPlatformActor, PLATFORMS, PLATFORM_ORDER } from "@/lib/adapters/registry";

describe("adapter registry contract", () => {
  it("exposes four platforms with approved actors and fallbacks", () => {
    expect(PLATFORM_ORDER).toEqual(["x", "linkedin", "instagram", "youtube"]);
    expect(PLATFORMS.x.actor).toBe("altimis/scweet");
    expect(PLATFORMS.x.fallback).toBe("xquik/x-tweet-scraper");
    expect(PLATFORMS.linkedin.actor).toBe("harvestapi/linkedin-profile-posts");
    expect(PLATFORMS.instagram.actor).toBe("sones/instagram-posts-scraper-lowcost");
    expect(PLATFORMS.youtube.actor).toBe("streamers/youtube-channel-scraper");
    expect(PLATFORMS.x.price).toBe("$0.30");
    expect(PLATFORMS.linkedin.price).toBe("$2.00");
  });

  it("resolves actor overrides", () => {
    expect(getPlatformActor("x")).toBe("altimis/scweet");
    expect(getPlatformActor("x", { x: "xquik/x-tweet-scraper" })).toBe("xquik/x-tweet-scraper");
  });

  it("includes six demo library creators", () => {
    expect(DEFAULT_LIBRARY_CREATORS).toHaveLength(6);
    expect(DEFAULT_LIBRARY_CREATORS.find((c) => c.id === "lib-1")?.name).toBe("Maya Chen");
  });
});
