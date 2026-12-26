import { describe, expect, it } from "vitest";
import {
  buildDemoTranscript,
  extractTranscriptFromApifyItems,
  formatTranscriptMarkdown,
  formatTranscriptPlainText,
  formatTranscriptTimestamp,
  parseSubtitleText,
  parseYouTubeCaptionXml,
} from "@/lib/youtube/transcript";

const CAPTION_XML = `<?xml version="1.0" encoding="utf-8"?>
<transcript>
  <text start="0.5" dur="2.5">Hello &amp; welcome</text>
  <text start="3.0" dur="4.0">to the channel</text>
</transcript>`;

describe("YouTube caption XML parser", () => {
  it("parses timedtext segments into millisecond boundaries and full text", () => {
    const parsed = parseYouTubeCaptionXml(CAPTION_XML, { language: "en" });
    expect(parsed.segments).toEqual([
      { startMs: 500, durationMs: 2500, text: "Hello & welcome" },
      { startMs: 3000, durationMs: 4000, text: "to the channel" },
    ]);
    expect(parsed.fullText).toBe("Hello & welcome to the channel");
    expect(parsed.language).toBe("en");
  });

  it("supports srv3 <p t d><s> word timing markup", () => {
    const srv3 = `<timedtext><body><p t="1200" d="3000"><s>Word</s><s> by</s><s> word</s></p></body></timedtext>`;
    const parsed = parseYouTubeCaptionXml(srv3);
    expect(parsed.segments).toEqual([
      { startMs: 1200, durationMs: 3000, text: "Word by word" },
    ]);
  });

  it("returns empty segments for malformed XML and unsafe DOCTYPE declarations", () => {
    expect(parseYouTubeCaptionXml("<transcript><broken>")).toEqual({
      language: "en",
      fullText: "",
      segments: [],
    });
    expect(
      parseYouTubeCaptionXml(
        `<!DOCTYPE transcript [<!ENTITY boom "x">]><transcript><text start="0" dur="1">&boom;</text></transcript>`,
      ).segments,
    ).toEqual([]);
  });
});

describe("subtitle and Apify transcript extraction", () => {
  it("parses WebVTT and SRT cue blocks into segments", () => {
    const vtt = `WEBVTT

00:00:01.000 --> 00:00:03.500
Hello <b>there</b>

00:01:04.250 --> 00:01:06.000
Second cue
`;
    const parsed = parseSubtitleText(vtt);
    expect(parsed.segments).toEqual([
      { startMs: 1000, durationMs: 2500, text: "Hello there" },
      { startMs: 64250, durationMs: 1750, text: "Second cue" },
    ]);
    expect(parsed.fullText).toBe("Hello there Second cue");

    const srt = `1
00:00:00,500 --> 00:00:02,000
First line

2
00:00:02,100 --> 00:00:04,000
Second line
`;
    expect(parseSubtitleText(srt).segments.map((s) => s.text)).toEqual([
      "First line",
      "Second line",
    ]);
  });

  it("extracts VTT subtitles or segment arrays from Apify actor items", () => {
    const fromVtt = extractTranscriptFromApifyItems([
      {
        id: "vid123",
        title: "A video",
        subtitles: `WEBVTT

00:00:00.000 --> 00:00:02.000
Apify subtitle text
`,
      },
    ]);
    expect(fromVtt).toMatchObject({
      source: "apify",
      language: "en",
      fullText: "Apify subtitle text",
    });

    const fromSegments = extractTranscriptFromApifyItems([
      {
        language: "es",
        transcript: {
          segments: [
            { startMs: 0, durationMs: 1000, text: "Hola" },
            { startMs: 1000, durationMs: 1200, text: "mundo" },
          ],
        },
      },
    ]);
    expect(fromSegments).toMatchObject({
      source: "apify",
      language: "es",
      fullText: "Hola mundo",
      segments: [
        { startMs: 0, durationMs: 1000, text: "Hola" },
        { startMs: 1000, durationMs: 1200, text: "mundo" },
      ],
    });

    expect(extractTranscriptFromApifyItems([{ title: "No captions here" }])).toBeNull();
  });
});

describe("transcript formatters and demo fixture", () => {
  const segments = [
    { startMs: 0, durationMs: 2000, text: "Intro line" },
    { startMs: 65000, durationMs: 2000, text: "Minute line" },
    { startMs: 3661000, durationMs: 2000, text: "Hour line" },
  ];

  it("formats plain text and timestamped Markdown", () => {
    expect(formatTranscriptPlainText({ fullText: "  Full text  " })).toBe("Full text");
    expect(
      formatTranscriptPlainText({
        fullText: "",
        segments: [{ startMs: 0, durationMs: 1, text: "A" }, { startMs: 1, durationMs: 1, text: "B" }],
      }),
    ).toBe("A B");
    expect(formatTranscriptTimestamp(0)).toBe("00:00");
    expect(formatTranscriptTimestamp(65000)).toBe("01:05");
    expect(formatTranscriptTimestamp(3661000)).toBe("1:01:01");
    const markdown = formatTranscriptMarkdown({ segments }, { title: "Demo" });
    expect(markdown).toContain("## Demo");
    expect(markdown).toContain("**00:00** Intro line");
    expect(markdown).toContain("**01:05** Minute line");
    expect(markdown).toContain("**1:01:01** Hour line");
  });

  it("builds a deterministic realistic demo fixture with zero cost", () => {
    const first = buildDemoTranscript({
      postId: "p-demo-1",
      title: "Two-tier YouTube ingestion",
      text: "Description",
    });
    const second = buildDemoTranscript({
      postId: "p-demo-1",
      title: "Two-tier YouTube ingestion",
      text: "Description",
    });
    expect(first).toEqual(second);
    expect(first.source).toBe("youtube_captions");
    expect(first.language).toBe("en");
    expect(first.segments.length).toBeGreaterThanOrEqual(5);
    expect(first.fullText).toContain("Two-tier YouTube ingestion");
    expect(first.segments.every((segment) => segment.text.length > 0)).toBe(true);
  });
});
