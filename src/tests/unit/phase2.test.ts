import { describe, expect, it } from "vitest";
import { analyzeComments, findContentIdeasFromComments } from "../../analysis/commentAnalyzer.js";
import {
  clusterVideosByTopic,
  findNicheGaps,
  mapCompetitors,
  scoreNiche,
  summarizeTranscript,
} from "../../analysis/nicheAnalyzer.js";
import {
  analyzeDescription,
  detectTitleFormulas,
  recommendTagsFromVideos,
} from "../../analysis/packagingAnalyzer.js";
import type { VideoDetails } from "../../youtube/videoService.js";

function makeVideo(
  overrides: Partial<VideoDetails> & { videoId: string; title: string; views: number },
): VideoDetails {
  return {
    videoId: overrides.videoId,
    title: overrides.title,
    description: overrides.description ?? "",
    channelId: overrides.channelId ?? "UC1234567890123456789012",
    channelTitle: overrides.channelTitle ?? "Test Channel",
    publishedAt: overrides.publishedAt ?? new Date().toISOString(),
    durationSeconds: 600,
    durationFormatted: "10:00",
    statistics: {
      viewCount: overrides.views,
      likeCount: 100,
      commentCount: 10,
    },
    thumbnails: {},
    tags: overrides.tags,
    ...overrides,
  };
}

describe("commentAnalyzer", () => {
  it("analyzes comment sentiment and questions", () => {
    const analysis = analyzeComments([
      {
        commentId: "1",
        authorDisplayName: "User",
        text: "How do I start a faceless channel?",
        likeCount: 50,
        publishedAt: new Date().toISOString(),
        replyCount: 2,
      },
      {
        commentId: "2",
        authorDisplayName: "Fan",
        text: "Love this video, so helpful!",
        likeCount: 20,
        publishedAt: new Date().toISOString(),
        replyCount: 0,
      },
    ]);

    expect(analysis.questionCount).toBe(1);
    expect(analysis.praiseCount).toBe(1);
    expect(analysis.contentIdeas.length).toBeGreaterThan(0);
  });

  it("extracts content ideas", () => {
    const ideas = findContentIdeasFromComments([
      {
        commentId: "1",
        authorDisplayName: "User",
        text: "Can you make a video about YouTube automation?",
        likeCount: 100,
        publishedAt: new Date().toISOString(),
        replyCount: 0,
      },
    ]);
    expect(ideas[0]?.signal).toBe("audience_question");
  });
});

describe("packagingAnalyzer", () => {
  it("analyzes description structure", () => {
    const result = analyzeDescription(
      "Learn AI automation.\n0:00 Intro\n1:00 Setup\nSubscribe for more!\nhttps://example.com",
      "AI Automation Guide",
    );
    expect(result.seoScore).toBeGreaterThan(40);
    expect(result.timestampCount).toBeGreaterThan(0);
    expect(result.ctaCount).toBeGreaterThan(0);
  });

  it("recommends tags from niche videos", () => {
    const tags = recommendTagsFromVideos(
      [
        makeVideo({ videoId: "1", title: "AI tools tutorial", views: 50000, tags: ["ai", "tools"] }),
        makeVideo({ videoId: "2", title: "Best AI apps", views: 30000, tags: ["ai", "apps"] }),
      ],
      "ai tools",
    );
    expect(tags.length).toBeGreaterThan(0);
    expect(tags[0]?.tag).toBeDefined();
  });

  it("detects title formulas", () => {
    const formulas = detectTitleFormulas([
      "How to Build AI Tools",
      "5 Ways to Automate YouTube",
      "iPhone vs Android",
    ]);
    expect(formulas.some((f) => f.formula === "how-to")).toBe(true);
    expect(formulas.some((f) => f.formula === "number-list")).toBe(true);
  });
});

describe("nicheAnalyzer", () => {
  it("scores a niche", () => {
    const videos = [
      makeVideo({ videoId: "1", title: "AI niche video", views: 80000 }),
      makeVideo({ videoId: "2", title: "Another AI video", views: 40000, channelId: "UC222" }),
    ];
    const result = scoreNiche("ai automation", videos);
    expect(result.overallScore).toBeGreaterThan(0);
    expect(result.keywordScore).toBeGreaterThan(0);
  });

  it("maps competitors by channel", () => {
    const competitors = mapCompetitors("ai", [
      makeVideo({ videoId: "1", title: "A", views: 10000, channelId: "UC1", channelTitle: "Ch1" }),
      makeVideo({ videoId: "2", title: "B", views: 5000, channelId: "UC1", channelTitle: "Ch1" }),
      makeVideo({ videoId: "3", title: "C", views: 8000, channelId: "UC2", channelTitle: "Ch2" }),
    ]);
    expect(competitors).toHaveLength(2);
    expect(competitors[0]?.channelId).toBe("UC1");
  });

  it("finds niche gaps", () => {
    const topicVideos = new Map([
      [
        "productivity",
        [makeVideo({ videoId: "1", title: "Low views", views: 1000 })],
      ],
    ]);
    const gaps = findNicheGaps(["productivity"], topicVideos);
    expect(gaps[0]?.topic).toBe("productivity");
  });

  it("clusters videos by topic", () => {
    const clusters = clusterVideosByTopic([
      makeVideo({ videoId: "1", title: "How to code in Python", views: 1000 }),
      makeVideo({ videoId: "2", title: "iPhone 16 review", views: 2000 }),
    ]);
    expect(clusters.length).toBeGreaterThan(0);
  });

  it("summarizes transcript", () => {
    const summary = summarizeTranscript(
      "Welcome to the channel. Today we explore AI automation for YouTube. This is a step by step guide. Subscribe for more content.",
    );
    expect(summary.wordCount).toBeGreaterThan(5);
    expect(summary.shortSummary.length).toBeGreaterThan(0);
  });
});
