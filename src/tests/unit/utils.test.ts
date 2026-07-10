import { describe, expect, it } from "vitest";
import {
  extractChannelId,
  extractHandle,
  extractVideoId,
  isChannelId,
  isVideoId,
  normalizeIdentifier,
} from "../../utils/ids.js";
import {
  engagementRate,
  median,
  parseIsoDuration,
  viewsPerDay,
} from "../../utils/duration.js";
import { analyzeTitle, analyzeTranscript } from "../../analysis/channelAnalyzer.js";
import { resolveToolName } from "../../server/toolRegistry.js";

describe("toolRegistry", () => {
  it("resolves underscore tool names from MCP clients", () => {
    expect(resolveToolName("youtube_strategy_channel_audit")).toBe(
      "youtube.strategy.channel_audit",
    );
    expect(resolveToolName("youtube_keyword_research")).toBe("youtube.keyword.research");
    expect(resolveToolName("youtube.trending.videos")).toBe("youtube.trending.videos");
  });
});

describe("ids", () => {
  it("parses video URLs", () => {
    expect(extractVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "dQw4w9WgXcQ",
    );
    expect(extractVideoId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(isVideoId("dQw4w9WgXcQ")).toBe(true);
  });

  it("parses channel identifiers", () => {
    expect(
      extractChannelId("https://www.youtube.com/channel/UC1234567890123456789012"),
    ).toBe("UC1234567890123456789012");
    expect(extractHandle("@mkbhd")).toBe("mkbhd");
    expect(extractHandle("https://www.youtube.com/@mkbhd")).toBe("mkbhd");
  });

  it("normalizes identifiers", () => {
    expect(normalizeIdentifier("@mkbhd").kind).toBe("handle");
    expect(normalizeIdentifier("UC1234567890123456789012").kind).toBe("channel_id");
    expect(isChannelId("UC1234567890123456789012")).toBe(true);
  });
});

describe("duration", () => {
  it("parses ISO 8601 durations", () => {
    expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
    expect(parseIsoDuration("PT15M")).toBe(900);
  });

  it("calculates metrics", () => {
    expect(median([1, 3, 5, 7])).toBe(4);
    expect(engagementRate(100, 50, 10000)).toBeCloseTo(1.5);
    expect(viewsPerDay(1000, new Date(Date.now() - 86400000 * 10).toISOString())).toBeCloseTo(
      100,
      0,
    );
  });
});

describe("analysis", () => {
  it("analyzes titles", () => {
    const result = analyzeTitle("How to Build 10 AI Tools in 30 Days");
    expect(result.score).toBeGreaterThan(50);
    expect(result.detectedFormulas).toContain("how-to");
  });

  it("analyzes transcripts", () => {
    const text =
      "Welcome to the channel. Today we explore productivity workflows. Subscribe for more content.";
    const result = analyzeTranscript(text);
    expect(result.wordCount).toBeGreaterThan(5);
    expect(result.structure.ctaCount).toBeGreaterThan(0);
  });
});
