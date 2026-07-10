import { describe, expect, it } from "vitest";
import type { VideoDetails } from "../../youtube/videoService.js";
import {
  compareChannels,
  computeVph,
  findOutliers,
  rankTrendingVideos,
  researchKeyword,
} from "../../analysis/researchAnalyzer.js";
import { hoursSince, viewsPerHour } from "../../utils/duration.js";

function makeVideo(
  overrides: Partial<VideoDetails> & { videoId: string; title: string; views: number },
): VideoDetails {
  const publishedAt =
    overrides.publishedAt ?? new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  return {
    videoId: overrides.videoId,
    title: overrides.title,
    description: overrides.description ?? "",
    channelId: overrides.channelId ?? "UC1234567890123456789012",
    channelTitle: overrides.channelTitle ?? "Test Channel",
    publishedAt,
    durationSeconds: 600,
    durationFormatted: "10:00",
    statistics: {
      viewCount: overrides.views,
      likeCount: overrides.statistics?.likeCount ?? 100,
      commentCount: overrides.statistics?.commentCount ?? 10,
    },
    thumbnails: { default: { url: "https://example.com/thumb.jpg" } },
    ...overrides,
  };
}

describe("duration vph", () => {
  it("computes views per hour", () => {
    const publishedAt = new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString();
    expect(hoursSince(publishedAt)).toBeGreaterThan(9);
    expect(viewsPerHour(1000, publishedAt)).toBeGreaterThan(90);
  });
});

describe("researchAnalyzer", () => {
  it("scores keyword research from search sample", () => {
    const videos = [
      makeVideo({ videoId: "a", title: "How to build AI tools", views: 50000 }),
      makeVideo({ videoId: "b", title: "Best AI tools 2026", views: 30000 }),
      makeVideo({ videoId: "c", title: "What are AI tools?", views: 20000 }),
    ];

    const result = researchKeyword("ai tools", videos);
    expect(result.overallScore).toBeGreaterThan(0);
    expect(result.topVideos).toHaveLength(3);
    expect(result.questions.length).toBeGreaterThan(0);
    expect(result.relatedKeywords.length).toBeGreaterThan(0);
  });

  it("computes VPH and trend bracket", () => {
    const video = makeVideo({
      videoId: "hot",
      title: "Trending video",
      views: 5000,
      publishedAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
    });

    const result = computeVph(video, 100);
    expect(result.viewsPerHour).toBeGreaterThan(500);
    expect(result.isTrending).toBe(true);
    expect(["hot", "viral"]).toContain(result.trendBracket);
  });

  it("finds outlier videos above baseline", () => {
    const videos = [
      makeVideo({ videoId: "1", title: "Normal", views: 1000 }),
      makeVideo({ videoId: "2", title: "Normal 2", views: 1200 }),
      makeVideo({ videoId: "3", title: "Breakout", views: 10000 }),
    ];

    const outliers = findOutliers(videos, { minOutlierScore: 2 });
    expect(outliers).toHaveLength(1);
    expect(outliers[0]?.videoId).toBe("3");
    expect(outliers[0]?.outlierScore).toBeGreaterThan(2);
  });

  it("ranks trending videos by VPH", () => {
    const videos = [
      makeVideo({
        videoId: "slow",
        title: "Slow",
        views: 100,
        publishedAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
      }),
      makeVideo({
        videoId: "fast",
        title: "Fast",
        views: 5000,
        publishedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      }),
    ];

    const trending = rankTrendingVideos(videos, { minVph: 0 });
    expect(trending[0]?.videoId).toBe("fast");
    expect(trending[0]?.viewsPerHour).toBeGreaterThan(trending[1]?.viewsPerHour ?? 0);
  });

  it("compares channels and picks winners", () => {
    const comparison = compareChannels([
      {
        profile: {
          channelId: "UC111",
          title: "Channel A",
          description: "",
          thumbnails: {},
          statistics: { subscriberCount: 10000, videoCount: 50 },
        },
        videos: [
          makeVideo({ videoId: "a1", title: "A1", views: 5000 }),
          makeVideo({ videoId: "a2", title: "A2", views: 4000 }),
        ],
      },
      {
        profile: {
          channelId: "UC222",
          title: "Channel B",
          description: "",
          thumbnails: {},
          statistics: { subscriberCount: 50000, videoCount: 100 },
        },
        videos: [
          makeVideo({ videoId: "b1", title: "B1", views: 50000 }),
          makeVideo({ videoId: "b2", title: "B2", views: 45000 }),
        ],
      },
    ]);

    expect(comparison.channels).toHaveLength(2);
    expect(comparison.winnerByMetric.medianViews).toBe("Channel B");
  });
});
