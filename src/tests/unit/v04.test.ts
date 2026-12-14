import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { quotaCostFor } from "../../config/defaults.js";
import { recencyToPublishedAfter } from "../../server/schemas.js";
import {
  buildChannelBaselines,
  findOutliers,
  researchKeyword,
  videoFormat,
} from "../../analysis/researchAnalyzer.js";
import {
  SuggestService,
  demandProbe,
  parseSuggestResponse,
  scoreDemand,
} from "../../youtube/suggestService.js";
import {
  TranscriptService,
  chooseTrack,
  decodeEntities,
  extractCaptionTracks,
  extractHook,
  extractInitialPlayerResponse,
  extractInnertubeKey,
  parseCaptionXml,
} from "../../youtube/transcriptService.js";
import type { VideoDetails } from "../../youtube/videoService.js";

beforeAll(() => {
  // Services cache through SQLite; point it at a throwaway file.
  process.env.YOUTUBE_API_KEY ??= "test-key";
  process.env.CACHE_DB_PATH = join(mkdtempSync(join(tmpdir(), "ytmcp-")), "cache.db");
});

const DAY = 86_400_000;

function makeVideo(
  o: Partial<VideoDetails> & { videoId: string; views: number; ageDays?: number },
): VideoDetails {
  return {
    videoId: o.videoId,
    title: o.title ?? `Video ${o.videoId}`,
    description: "",
    channelId: o.channelId ?? "UCaaaaaaaaaaaaaaaaaaaaaa",
    channelTitle: o.channelTitle ?? "Channel",
    publishedAt: new Date(Date.now() - (o.ageDays ?? 30) * DAY).toISOString(),
    durationSeconds: o.durationSeconds ?? 600,
    durationFormatted: "10:00",
    statistics: { viewCount: o.views, likeCount: 10, commentCount: 1 },
    thumbnails: {},
  };
}

function fakeFetch(routes: Array<[RegExp, string | ((url: string) => string)]>) {
  const calls: string[] = [];
  const impl = async (url: string) => {
    calls.push(url);
    const route = routes.find(([re]) => re.test(url));
    if (!route) return { ok: false, status: 404, text: async () => "" };
    const body = typeof route[1] === "function" ? route[1](url) : route[1];
    return { ok: true, status: 200, text: async () => body };
  };
  return { impl, calls };
}

describe("quota accounting", () => {
  it("charges search 100 units whether named search or search.list", () => {
    expect(quotaCostFor("search")).toBe(100);
    expect(quotaCostFor("search.list")).toBe(100);
    expect(quotaCostFor("videos")).toBe(1);
    expect(quotaCostFor("somethingNew")).toBe(1);
  });

  it("produces stable publishedAfter values so searches hit the cache", () => {
    const a = recencyToPublishedAfter("pastWeek");
    const b = recencyToPublishedAfter("pastWeek");
    expect(a).toBe(b);
    expect(a).toMatch(/T\d{2}:00:00\.000Z$/);
    expect(recencyToPublishedAfter("any")).toBeUndefined();
  });
});

describe("autocomplete", () => {
  it("parses JSON and JSONP response shapes", () => {
    expect(parseSuggestResponse('["ai tools",["ai tools for students","ai tools 2026"]]')).toEqual([
      "ai tools for students",
      "ai tools 2026",
    ]);
    expect(
      parseSuggestResponse(
        'window.google.ac.h(["ai",[["ai tools",0,[512]],["AI News",0]],{"k":1}])',
      ),
    ).toEqual(["ai tools", "ai news"]);
    expect(parseSuggestResponse("<html>blocked</html>")).toEqual([]);
  });

  it("builds a shorter probe a searcher would type", () => {
    expect(demandProbe("ai tools for students")).toBe("ai tools for st");
    expect(demandProbe("minecraft")).toBe("minec");
  });

  it("scores demand from prefix rank and long-tail completions", () => {
    const strong = scoreDemand(
      "ai tools",
      "ai to",
      ["ai tools", "ai tools free", "ai tool"],
      ["ai tools for students", "ai tools free", "ai tools 2026"],
    );
    expect(strong.rankForPrefix).toBe(1);
    expect(strong.completionCount).toBe(3);
    expect(strong.score).toBe(72);

    const none = scoreDemand("zzq widget", "zzq wi", [], []);
    expect(none.rankForPrefix).toBeNull();
    expect(none.score).toBe(0);
    expect(none.interpretation).toMatch(/No autocomplete/);
  });

  it("expands a seed, dedupes, and ranks repeated suggestions higher", async () => {
    const { impl, calls } = fakeFetch([
      [/q=how\+to\+bake\+bread/, '["",["how to bake bread at home","how to bake bread without yeast"]]'],
      [/q=bake\+bread(&|$)/, '["",["bake bread at home","bake bread without yeast","bake bread"]]'],
      [/q=bake\+bread\+for\+beginners/, '["",["bake bread without yeast"]]'],
      [/q=/, '["",[]]'],
    ]);
    const service = new SuggestService(impl);
    const result = await service.expand("bake bread", { forceRefresh: true });
    expect(calls.length).toBe(result.probes);
    expect(result.failedProbes).toBe(0);
    const keywords = result.suggestions.map((s) => s.keyword);
    expect(keywords).not.toContain("bake bread");
    expect(keywords[0]).toBe("bake bread without yeast");
    expect(result.suggestions.find((s) => s.keyword.startsWith("how to"))?.kind).toBe("question");
  });

  it("throws only when every probe fails", async () => {
    const service = new SuggestService(async () => ({ ok: false, status: 403, text: async () => "" }));
    await expect(service.expand("x", { forceRefresh: true, modifiers: false, questions: false })).rejects.toThrow(
      /All autocomplete requests failed/,
    );
  });
});

describe("keyword research scoring", () => {
  const videos = [
    makeVideo({ videoId: "a", views: 200_000, channelId: "UCbig", ageDays: 900 }),
    makeVideo({ videoId: "b", views: 50_000, channelId: "UCsmall1", ageDays: 800 }),
    makeVideo({ videoId: "c", views: 20_000, channelId: "UCsmall2", ageDays: 1000 }),
  ];

  it("never reports an invented monthly search volume", () => {
    const result = researchKeyword("ai tools", videos);
    expect(JSON.stringify(result)).not.toMatch(/estimatedMonthlySearches/);
    expect(result.competition.note).toMatch(/Proxy/);
    expect(result.scoreBreakdown.length).toBeGreaterThan(2);
  });

  it("uses channel sizes and autocomplete when available", () => {
    const subs = new Map([
      ["UCbig", 2_000_000],
      ["UCsmall1", 20_000],
      ["UCsmall2", 8_000],
    ]);
    const demand = scoreDemand("ai tools", "ai to", ["ai tools"], ["ai tools free"]);
    const result = researchKeyword("ai tools", videos, {
      channelSubscribers: subs,
      demand,
      suggestions: ["ai tools free", "how to use ai tools"],
    });
    expect(result.competition.medianChannelSubscribers).toBe(20_000);
    expect(result.competition.smallChannelShare).toBeCloseTo(0.67, 2);
    expect(result.demand.autocomplete?.rankForPrefix).toBe(1);
    expect(result.questions[0]).toEqual({ title: "how to use ai tools", source: "autocomplete" });
    expect(result.topVideos[0].channelSubscribers).toBe(2_000_000);
    // Old results earn a freshness reduction in competition.
    expect(result.scoreBreakdown.some((line) => line.startsWith("Freshness gap"))).toBe(true);
  });
});

describe("channel-relative outliers", () => {
  it("does not flag a big channel's normal video as an outlier", () => {
    // Search sample: big channel's average video vs small channel's breakout.
    const results = [
      makeVideo({ videoId: "big1", views: 1_000_000, channelId: "UCbig" }),
      makeVideo({ videoId: "s1", views: 60_000, channelId: "UCsmall" }),
      makeVideo({ videoId: "x", views: 5_000, channelId: "UCother" }),
      makeVideo({ videoId: "y", views: 4_000, channelId: "UCother" }),
    ];
    const uploads = [
      ...[900_000, 1_100_000, 1_000_000, 950_000].map((v, i) =>
        makeVideo({ videoId: `b${i}`, views: v, channelId: "UCbig" }),
      ),
      ...[3_000, 5_000, 4_000, 6_000].map((v, i) =>
        makeVideo({ videoId: `m${i}`, views: v, channelId: "UCsmall" }),
      ),
    ];
    const naive = findOutliers(results, { minOutlierScore: 3 });
    expect(naive.map((o) => o.videoId)).toContain("big1");

    const outliers = findOutliers(results, {
      minOutlierScore: 3,
      channelBaseline: buildChannelBaselines(uploads),
    });
    const ids = outliers.map((o) => o.videoId);
    expect(ids).toContain("s1");
    expect(ids).not.toContain("big1");
    expect(outliers.find((o) => o.videoId === "s1")?.baselineSource).toBe("channel_median");
  });

  it("keeps Shorts and long-form baselines separate and ignores fresh uploads", () => {
    const uploads = [
      ...[10_000, 12_000, 11_000].map((v, i) =>
        makeVideo({ videoId: `l${i}`, views: v, durationSeconds: 900 }),
      ),
      ...[500_000, 600_000, 550_000].map((v, i) =>
        makeVideo({ videoId: `s${i}`, views: v, durationSeconds: 45 }),
      ),
      makeVideo({ videoId: "fresh", views: 10, durationSeconds: 900, ageDays: 1 }),
    ];
    const baseline = buildChannelBaselines(uploads);
    expect(videoFormat(uploads[3])).toBe("short");
    expect(baseline(makeVideo({ videoId: "q", views: 1, durationSeconds: 900 }))).toBe(11_000);
    expect(baseline(makeVideo({ videoId: "r", views: 1, durationSeconds: 30 }))).toBe(550_000);
    expect(baseline(makeVideo({ videoId: "z", views: 1, channelId: "UCunknown" }))).toBeUndefined();
  });
});

describe("transcript adapter", () => {
  const CLASSIC = `<?xml version="1.0"?><transcript>
    <text start="0.4" dur="2.1">Welcome back &amp;#39;everyone&amp;#39;</text>
    <text start="2.5" dur="3">today we&#39;re testing &lt;b&gt;bread&lt;/b&gt;</text>
    <text start="40" dur="2">later part</text>
  </transcript>`;
  const SRV3 = `<timedtext format="3"><body>
    <p t="0" d="1500"><s>hello</s><s t="500"> there</s></p>
    <p t="1500" d="800"></p>
    <p t="2300" d="1000">world</p>
  </body></timedtext>`;

  it("parses classic and srv3 caption XML", () => {
    const classic = parseCaptionXml(CLASSIC);
    expect(classic).toHaveLength(3);
    expect(classic[0]).toEqual({ start: 0.4, duration: 2.1, text: "Welcome back 'everyone'" });
    expect(classic[1].text).toBe("today we're testing bread");

    const srv3 = parseCaptionXml(SRV3);
    expect(srv3).toEqual([
      { start: 0, duration: 1.5, text: "hello there" },
      { start: 2.3, duration: 1, text: "world" },
    ]);
  });

  it("decodes entities and extracts the hook", () => {
    expect(decodeEntities("a &amp; b &#8217; &#x2014;")).toBe("a & b ’ —");
    expect(extractHook(parseCaptionXml(CLASSIC), 30)).toBe(
      "Welcome back 'everyone' today we're testing bread",
    );
  });

  const player = {
    playabilityStatus: { status: "OK" },
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: [
          { baseUrl: "https://cap/asr-en?x=1&fmt=srv3", languageCode: "en", kind: "asr", name: { simpleText: "English (auto-generated)" } },
          { baseUrl: "https://cap/manual-de?x=1", languageCode: "de", name: { runs: [{ text: "German" }] } },
          { baseUrl: "https://cap/manual-en?x=1", languageCode: "en-US", name: { simpleText: "English" } },
        ],
      },
    },
  };

  it("prefers manual captions in the requested language", () => {
    const tracks = extractCaptionTracks(player);
    expect(tracks[0].baseUrl).toBe("https://cap/asr-en?x=1");
    expect(chooseTrack(tracks, "en")?.baseUrl).toBe("https://cap/manual-en?x=1");
    expect(chooseTrack(tracks, "de")?.name).toBe("German");
    expect(chooseTrack(tracks, "fr")?.isAutoGenerated).toBe(false);
    expect(chooseTrack([], "en")).toBeNull();
  });

  it("extracts the innertube key and embedded player response", () => {
    const html = `<script>ytcfg.set({"INNERTUBE_API_KEY": "KEY123"});var ytInitialPlayerResponse = ${JSON.stringify(
      { ...player, note: "brace } in \"string\"" },
    )};var other = {};</script>`;
    expect(extractInnertubeKey(html)).toBe("KEY123");
    expect(extractInitialPlayerResponse(html)?.playabilityStatus?.status).toBe("OK");
    expect(extractInitialPlayerResponse("<html></html>")).toBeNull();
  });

  it("fetches a transcript end to end through the player API", async () => {
    const { impl, calls } = fakeFetch([
      [/youtube\.com\/watch/, `"INNERTUBE_API_KEY":"KEY123"`],
      [/youtubei\/v1\/player/, JSON.stringify(player)],
      [/cap\/manual-en/, CLASSIC],
    ]);
    const service = new TranscriptService(impl as never);
    const t = await service.getTranscript("dQw4w9WgXcQ", { forceRefresh: true });
    expect(t.language).toBe("en-US");
    expect(t.isAutoGenerated).toBe(false);
    expect(t.segments).toHaveLength(3);
    expect(t.availableLanguages).toHaveLength(3);
    expect(calls.some((c) => c.includes("key=KEY123"))).toBe(true);
  });

  it("reports unplayable videos and missing captions clearly", async () => {
    const blocked = new TranscriptService(
      fakeFetch([
        [/watch/, `"INNERTUBE_API_KEY":"K"`],
        [/player/, JSON.stringify({ playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm your age" } })],
      ]).impl as never,
    );
    await expect(blocked.getTranscript("aaaaaaaaaaa", { forceRefresh: true })).rejects.toThrow(
      /LOGIN_REQUIRED: Sign in to confirm your age/,
    );

    const noCaps = new TranscriptService(
      fakeFetch([
        [/watch/, `"INNERTUBE_API_KEY":"K"`],
        [/player/, JSON.stringify({ playabilityStatus: { status: "OK" } })],
      ]).impl as never,
    );
    await expect(noCaps.getTranscript("bbbbbbbbbbb", { forceRefresh: true })).rejects.toThrow(
      /no captions/,
    );
  });
});
