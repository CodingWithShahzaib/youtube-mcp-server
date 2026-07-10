import type { ChannelProfile } from "../youtube/channelService.js";
import type { VideoDetails } from "../youtube/videoService.js";
import {
  daysSince,
  engagementRate,
  hoursSince,
  median,
  viewsPerDay,
  viewsPerHour,
} from "../utils/duration.js";

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of",
  "with", "by", "from", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "do", "does", "did", "will", "would", "could", "should",
  "may", "might", "must", "shall", "can", "need", "i", "you", "he", "she",
  "it", "we", "they", "my", "your", "his", "her", "its", "our", "their",
  "this", "that", "these", "those", "what", "which", "who", "whom", "how",
  "why", "when", "where", "not", "no", "yes", "all", "any", "some", "most",
  "video", "videos", "youtube", "channel", "new", "latest", "best", "top",
]);

function bracketLabel(score: number): "low" | "medium" | "high" | "very_high" {
  if (score >= 80) return "very_high";
  if (score >= 60) return "high";
  if (score >= 35) return "medium";
  return "low";
}

function extractTitleWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

function extractTopicTerms(videos: VideoDetails[], limit = 8): string[] {
  const counts = new Map<string, number>();
  for (const video of videos) {
    for (const word of extractTitleWords(video.title)) {
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word]) => word);
}

export interface KeywordResearchResult {
  keyword: string;
  overallScore: number;
  overallBracket: "low" | "medium" | "high" | "very_high";
  searchVolume: {
    score: number;
    bracket: "low" | "medium" | "high" | "very_high";
    estimatedMonthlySearches: number;
    note: string;
  };
  competition: {
    score: number;
    bracket: "low" | "medium" | "high" | "very_high";
    uniqueChannels: number;
    totalResults: number;
    note: string;
  };
  topVideos: Array<{
    videoId: string;
    title: string;
    channelTitle: string;
    views: number;
    viewsPerHour: number;
    publishedAt: string;
  }>;
  relatedKeywords: Array<{ keyword: string; count: number }>;
  matchingTerms: Array<{ term: string; count: number }>;
  questions: Array<{ title: string; videoId: string }>;
  confidence: "low" | "medium";
}

export function researchKeyword(
  keyword: string,
  videos: VideoDetails[],
): KeywordResearchResult {
  if (videos.length === 0) {
    return {
      keyword,
      overallScore: 0,
      overallBracket: "low",
      searchVolume: {
        score: 0,
        bracket: "low",
        estimatedMonthlySearches: 0,
        note: "No search results found",
      },
      competition: {
        score: 0,
        bracket: "low",
        uniqueChannels: 0,
        totalResults: 0,
        note: "No competing videos found",
      },
      topVideos: [],
      relatedKeywords: [],
      matchingTerms: [],
      questions: [],
      confidence: "low",
    };
  }

  const views = videos.map((v) => v.statistics.viewCount);
  const avgViews = views.reduce((a, b) => a + b, 0) / views.length;
  const uniqueChannels = new Set(videos.map((v) => v.channelId)).size;
  const channelDiversity = uniqueChannels / videos.length;

  const demandScore = Math.min(
    100,
    Math.round((avgViews / 50000) * 60 + videos.length * 2 + 20),
  );
  const competitionScore = Math.min(
    100,
    Math.round(channelDiversity * 70 + (avgViews / 100000) * 30),
  );
  const overallScore = Math.round(
    demandScore * 0.55 + (100 - competitionScore) * 0.45,
  );

  const estimatedMonthlySearches = Math.round(
    avgViews * videos.length * 0.15 + videos.length * 500,
  );

  const relatedCounts = new Map<string, number>();
  const matchingCounts = new Map<string, number>();
  const keywordLower = keyword.toLowerCase();
  const keywordParts = keywordLower.split(/\s+/).filter(Boolean);

  for (const video of videos) {
    const titleWords = extractTitleWords(video.title);
    for (const word of titleWords) {
      relatedCounts.set(word, (relatedCounts.get(word) ?? 0) + 1);
      if (keywordParts.some((part) => word.includes(part) || part.includes(word))) {
        matchingCounts.set(word, (matchingCounts.get(word) ?? 0) + 1);
      }
    }
  }

  const relatedKeywords = [...relatedCounts.entries()]
    .filter(([word]) => !keywordParts.includes(word))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([keyword, count]) => ({ keyword, count }));

  const matchingTerms = [...matchingCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([term, count]) => ({ term, count }));

  const questions = videos
    .filter((v) => v.title.includes("?"))
    .slice(0, 8)
    .map((v) => ({ title: v.title, videoId: v.videoId }));

  const topVideos = [...videos]
    .sort((a, b) => b.statistics.viewCount - a.statistics.viewCount)
    .slice(0, 5)
    .map((v) => ({
      videoId: v.videoId,
      title: v.title,
      channelTitle: v.channelTitle,
      views: v.statistics.viewCount,
      viewsPerHour: Math.round(viewsPerHour(v.statistics.viewCount, v.publishedAt) * 10) / 10,
      publishedAt: v.publishedAt,
    }));

  return {
    keyword,
    overallScore,
    overallBracket: bracketLabel(overallScore),
    searchVolume: {
      score: demandScore,
      bracket: bracketLabel(demandScore),
      estimatedMonthlySearches,
      note: "Estimated from search result view counts; not official YouTube search volume",
    },
    competition: {
      score: competitionScore,
      bracket: bracketLabel(competitionScore),
      uniqueChannels,
      totalResults: videos.length,
      note: "Higher score means more established channels dominate results",
    },
    topVideos,
    relatedKeywords,
    matchingTerms,
    questions,
    confidence: videos.length >= 10 ? "medium" : "low",
  };
}

export interface VphResult {
  videoId: string;
  title: string;
  views: number;
  hoursSincePublish: number;
  viewsPerHour: number;
  viewsPerDay: number;
  isTrending: boolean;
  trendBracket: "cold" | "warming" | "hot" | "viral";
}

export function computeVph(video: VideoDetails, trendingThreshold = 100): VphResult {
  const views = video.statistics.viewCount;
  const hours = hoursSince(video.publishedAt);
  const vph = viewsPerHour(views, video.publishedAt);
  const vpd = viewsPerDay(views, video.publishedAt);

  let trendBracket: VphResult["trendBracket"] = "cold";
  if (vph >= 1000) trendBracket = "viral";
  else if (vph >= trendingThreshold) trendBracket = "hot";
  else if (vph >= 25) trendBracket = "warming";

  return {
    videoId: video.videoId,
    title: video.title,
    views,
    hoursSincePublish: Math.round(hours * 10) / 10,
    viewsPerHour: Math.round(vph * 10) / 10,
    viewsPerDay: Math.round(vpd * 10) / 10,
    isTrending: vph >= trendingThreshold,
    trendBracket,
  };
}

export interface OutlierVideo {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  views: number;
  outlierScore: number;
  viewsPerHour: number;
  baselineViews: number;
  publishedAt: string;
  reason: string;
}

export function findOutliers(
  videos: VideoDetails[],
  options: { minOutlierScore?: number; baselineViews?: number } = {},
): OutlierVideo[] {
  const minScore = options.minOutlierScore ?? 2;
  const views = videos.map((v) => v.statistics.viewCount);
  const baseline = options.baselineViews ?? median(views);

  if (baseline <= 0) return [];

  return videos
    .map((video) => {
      const outlierScore = video.statistics.viewCount / baseline;
      return {
        video,
        outlierScore,
      };
    })
    .filter(({ outlierScore }) => outlierScore >= minScore)
    .sort((a, b) => b.outlierScore - a.outlierScore)
    .map(({ video, outlierScore }) => ({
      videoId: video.videoId,
      title: video.title,
      channelId: video.channelId,
      channelTitle: video.channelTitle,
      views: video.statistics.viewCount,
      outlierScore: Math.round(outlierScore * 100) / 100,
      viewsPerHour: Math.round(
        viewsPerHour(video.statistics.viewCount, video.publishedAt) * 10,
      ) / 10,
      baselineViews: Math.round(baseline),
      publishedAt: video.publishedAt,
      reason: `${Math.round(outlierScore * 100) / 100}x baseline (${Math.round(baseline).toLocaleString()} views)`,
    }));
}

export interface ChannelComparisonEntry {
  channelId: string;
  channelTitle: string;
  subscriberCount?: number;
  videoCount?: number;
  analyzedVideos: number;
  medianViews: number;
  averageViewsPerDay: number;
  averageEngagementRate: number;
  videosPerWeek: number;
  outlierRate: number;
  topVideo: { videoId: string; title: string; views: number } | null;
}

export function compareChannels(
  profiles: Array<{ profile: ChannelProfile; videos: VideoDetails[] }>,
): {
  channels: ChannelComparisonEntry[];
  winnerByMetric: Record<string, string>;
} {
  const channels = profiles.map(({ profile, videos }) => {
    const viewCounts = videos.map((v) => v.statistics.viewCount);
    const medianViews = median(viewCounts);
    const snapshots = videos.map((v) => ({
      vpd: viewsPerDay(v.statistics.viewCount, v.publishedAt),
      er: engagementRate(
        v.statistics.likeCount,
        v.statistics.commentCount,
        v.statistics.viewCount,
      ),
      outlier: medianViews > 0 ? v.statistics.viewCount / medianViews : 0,
    }));

    const sortedByDate = [...videos].sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
    );
    const gaps: number[] = [];
    for (let i = 0; i < sortedByDate.length - 1; i++) {
      const current = new Date(sortedByDate[i]!.publishedAt).getTime();
      const next = new Date(sortedByDate[i + 1]!.publishedAt).getTime();
      gaps.push((current - next) / (1000 * 60 * 60 * 24));
    }
    const averageGapDays =
      gaps.length > 0 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
    const videosPerWeek = averageGapDays > 0 ? 7 / averageGapDays : 0;

    const topVideo = [...videos].sort(
      (a, b) => b.statistics.viewCount - a.statistics.viewCount,
    )[0];

    return {
      channelId: profile.channelId,
      channelTitle: profile.title,
      subscriberCount: profile.statistics.subscriberCount,
      videoCount: profile.statistics.videoCount,
      analyzedVideos: videos.length,
      medianViews: Math.round(medianViews),
      averageViewsPerDay:
        Math.round(
          (snapshots.reduce((s, x) => s + x.vpd, 0) / Math.max(snapshots.length, 1)) * 10,
        ) / 10,
      averageEngagementRate:
        Math.round(
          (snapshots.reduce((s, x) => s + x.er, 0) / Math.max(snapshots.length, 1)) * 100,
        ) / 100,
      videosPerWeek: Math.round(videosPerWeek * 100) / 100,
      outlierRate:
        Math.round(
          (snapshots.filter((s) => s.outlier >= 2).length / Math.max(snapshots.length, 1)) *
            100,
        ) / 100,
      topVideo: topVideo
        ? {
            videoId: topVideo.videoId,
            title: topVideo.title,
            views: topVideo.statistics.viewCount,
          }
        : null,
    };
  });

  const winnerByMetric: Record<string, string> = {};
  const pickWinner = (
    metric: keyof Pick<
      ChannelComparisonEntry,
      "medianViews" | "averageViewsPerDay" | "averageEngagementRate" | "videosPerWeek" | "outlierRate"
    >,
  ) => {
    const sorted = [...channels].sort((a, b) => b[metric] - a[metric]);
    if (sorted[0]) winnerByMetric[metric] = sorted[0].channelTitle;
  };

  pickWinner("medianViews");
  pickWinner("averageViewsPerDay");
  pickWinner("averageEngagementRate");
  pickWinner("videosPerWeek");
  pickWinner("outlierRate");

  return { channels, winnerByMetric };
}

export interface SimilarChannel {
  channelId: string;
  channelTitle: string;
  similarityScore: number;
  sharedTerms: string[];
  subscriberCount?: number;
  videoCount?: number;
  sampleTitle?: string;
}

export function scoreSimilarChannels(
  sourceProfile: ChannelProfile,
  sourceTerms: string[],
  candidates: Array<{
    channelId: string;
    channelTitle: string;
    subscriberCount?: number;
    videoCount?: number;
    sampleTitle?: string;
    sampleTitles?: string[];
  }>,
): SimilarChannel[] {
  const sourceTermSet = new Set(sourceTerms);

  return candidates
    .filter((c) => c.channelId !== sourceProfile.channelId)
    .map((candidate) => {
      const candidateTerms = new Set<string>();
      if (candidate.sampleTitle) {
        for (const word of extractTitleWords(candidate.sampleTitle)) {
          candidateTerms.add(word);
        }
      }
      for (const title of candidate.sampleTitles ?? []) {
        for (const word of extractTitleWords(title)) {
          candidateTerms.add(word);
        }
      }

      const sharedTerms = [...sourceTermSet].filter((term) => candidateTerms.has(term));
      const unionSize = new Set([...sourceTermSet, ...candidateTerms]).size || 1;
      const jaccard = sharedTerms.length / unionSize;

      const sourceSubs = sourceProfile.statistics.subscriberCount ?? 0;
      const candidateSubs = candidate.subscriberCount ?? 0;
      const subRatio =
        sourceSubs > 0 && candidateSubs > 0
          ? Math.min(sourceSubs, candidateSubs) / Math.max(sourceSubs, candidateSubs)
          : 0.5;

      const similarityScore = Math.round((jaccard * 70 + subRatio * 30) * 100) / 100;

      return {
        channelId: candidate.channelId,
        channelTitle: candidate.channelTitle,
        similarityScore,
        sharedTerms,
        subscriberCount: candidate.subscriberCount,
        videoCount: candidate.videoCount,
        sampleTitle: candidate.sampleTitle,
      };
    })
    .filter((c) => c.similarityScore > 0)
    .sort((a, b) => b.similarityScore - a.similarityScore);
}

export interface TrendingVideo {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  views: number;
  viewsPerHour: number;
  hoursSincePublish: number;
  outlierScore: number;
  publishedAt: string;
}

export function rankTrendingVideos(
  videos: VideoDetails[],
  options: { minVph?: number } = {},
): TrendingVideo[] {
  const minVph = options.minVph ?? 0;
  const medianViews = median(videos.map((v) => v.statistics.viewCount));

  return [...videos]
    .map((video) => {
      const vph = viewsPerHour(video.statistics.viewCount, video.publishedAt);
      const outlierScore =
        medianViews > 0 ? video.statistics.viewCount / medianViews : 0;
      return {
        videoId: video.videoId,
        title: video.title,
        channelId: video.channelId,
        channelTitle: video.channelTitle,
        views: video.statistics.viewCount,
        viewsPerHour: Math.round(vph * 10) / 10,
        hoursSincePublish: Math.round(hoursSince(video.publishedAt) * 10) / 10,
        outlierScore: Math.round(outlierScore * 100) / 100,
        publishedAt: video.publishedAt,
      };
    })
    .filter((v) => v.viewsPerHour >= minVph)
    .sort((a, b) => b.viewsPerHour - a.viewsPerHour);
}

export { extractTopicTerms };
