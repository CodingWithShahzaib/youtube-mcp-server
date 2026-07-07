import type { ChannelProfile } from "../youtube/channelService.js";
import type { VideoDetails } from "../youtube/videoService.js";
import {
  engagementRate,
  median,
  viewsPerDay,
} from "../utils/duration.js";

export interface ChannelAuditResult {
  channelId: string;
  channelTitle: string;
  analyzedVideoCount: number;
  uploadCadence: {
    videosPerWeek: number;
    consistencyScore: number;
    averageGapDays: number;
    publishingPattern: string[];
  };
  performance: {
    medianViews: number;
    averageViewsPerDay: number;
    averageEngagementRate: number;
    outlierCount: number;
  };
  topVideos: Array<{
    videoId: string;
    title: string;
    views: number;
    viewsPerDay: number;
    engagementRate: number;
  }>;
  outlierVideos: Array<{
    videoId: string;
    title: string;
    views: number;
    outlierScore: number;
    reason: string;
  }>;
  titlePatterns: {
    averageLength: number;
    commonWords: Array<{ word: string; count: number }>;
    detectedFormulas: string[];
  };
  thumbnailAvailability: {
    allHaveThumbnails: boolean;
    missingCount: number;
  };
}

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of",
  "with", "by", "from", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "do", "does", "did", "will", "would", "could", "should",
  "may", "might", "must", "shall", "can", "need", "i", "you", "he", "she",
  "it", "we", "they", "my", "your", "his", "her", "its", "our", "their",
  "this", "that", "these", "those", "what", "which", "who", "whom", "how",
  "why", "when", "where", "not", "no", "yes", "all", "any", "some", "most",
]);

export function auditChannel(
  profile: ChannelProfile,
  videos: VideoDetails[],
): ChannelAuditResult {
  const sortedByDate = [...videos].sort(
    (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
  );

  const views = videos.map((v) => v.statistics.viewCount);
  const medianViews = median(views);

  const snapshots = videos.map((v) => ({
    video: v,
    vpd: viewsPerDay(v.statistics.viewCount, v.publishedAt),
    er: engagementRate(
      v.statistics.likeCount,
      v.statistics.commentCount,
      v.statistics.viewCount,
    ),
    outlierScore: medianViews > 0 ? v.statistics.viewCount / medianViews : 0,
  }));

  const topVideos = [...snapshots]
    .sort((a, b) => b.video.statistics.viewCount - a.video.statistics.viewCount)
    .slice(0, 5)
    .map(({ video, vpd, er }) => ({
      videoId: video.videoId,
      title: video.title,
      views: video.statistics.viewCount,
      viewsPerDay: Math.round(vpd * 10) / 10,
      engagementRate: Math.round(er * 100) / 100,
    }));

  const outlierVideos = snapshots
    .filter((s) => s.outlierScore >= 2)
    .sort((a, b) => b.outlierScore - a.outlierScore)
    .slice(0, 5)
    .map(({ video, outlierScore }) => ({
      videoId: video.videoId,
      title: video.title,
      views: video.statistics.viewCount,
      outlierScore: Math.round(outlierScore * 100) / 100,
      reason: `${Math.round(outlierScore * 100) / 100}x channel median views`,
    }));

  const gaps: number[] = [];
  for (let i = 0; i < sortedByDate.length - 1; i++) {
    const current = new Date(sortedByDate[i]!.publishedAt).getTime();
    const next = new Date(sortedByDate[i + 1]!.publishedAt).getTime();
    gaps.push((current - next) / (1000 * 60 * 60 * 24));
  }

  const averageGapDays =
    gaps.length > 0 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
  const videosPerWeek = averageGapDays > 0 ? 7 / averageGapDays : 0;
  const gapVariance =
    gaps.length > 1
      ? gaps.reduce((sum, g) => sum + Math.pow(g - averageGapDays, 2), 0) /
        gaps.length
      : 0;
  const consistencyScore = Math.max(
    0,
    Math.min(100, 100 - Math.sqrt(gapVariance) * 10),
  );

  const wordCounts = new Map<string, number>();
  for (const video of videos) {
    const words = video.title
      .toLowerCase()
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
    for (const word of words) {
      wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
    }
  }

  const commonWords = [...wordCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([word, count]) => ({ word, count }));

  const avgTitleLength =
    videos.length > 0
      ? videos.reduce((sum, v) => sum + v.title.length, 0) / videos.length
      : 0;

  const formulas: string[] = [];
  const titles = videos.map((v) => v.title);
  if (titles.filter((t) => t.includes("?")).length >= titles.length * 0.3) {
    formulas.push("Question-based titles");
  }
  if (titles.filter((t) => /\d/.test(t)).length >= titles.length * 0.3) {
    formulas.push("Number-driven titles");
  }
  if (titles.filter((t) => /how to/i.test(t)).length >= titles.length * 0.2) {
    formulas.push("How-to format");
  }
  if (titles.filter((t) => /vs\.?/i.test(t)).length >= titles.length * 0.2) {
    formulas.push("Comparison (vs) format");
  }

  const missingThumbnails = videos.filter(
    (v) => Object.keys(v.thumbnails).length === 0,
  ).length;

  const dayCounts = new Map<string, number>();
  for (const video of videos) {
    const day = new Date(video.publishedAt).toLocaleDateString("en-US", {
      weekday: "long",
    });
    dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
  }
  const publishingPattern = [...dayCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([day, count]) => `${day} (${count})`);

  return {
    channelId: profile.channelId,
    channelTitle: profile.title,
    analyzedVideoCount: videos.length,
    uploadCadence: {
      videosPerWeek: Math.round(videosPerWeek * 100) / 100,
      consistencyScore: Math.round(consistencyScore),
      averageGapDays: Math.round(averageGapDays * 10) / 10,
      publishingPattern,
    },
    performance: {
      medianViews,
      averageViewsPerDay:
        Math.round(
          (snapshots.reduce((s, x) => s + x.vpd, 0) / Math.max(snapshots.length, 1)) *
            10,
        ) / 10,
      averageEngagementRate:
        Math.round(
          (snapshots.reduce((s, x) => s + x.er, 0) / Math.max(snapshots.length, 1)) *
            100,
        ) / 100,
      outlierCount: outlierVideos.length,
    },
    topVideos,
    outlierVideos,
    titlePatterns: {
      averageLength: Math.round(avgTitleLength),
      commonWords,
      detectedFormulas: formulas,
    },
    thumbnailAvailability: {
      allHaveThumbnails: missingThumbnails === 0,
      missingCount: missingThumbnails,
    },
  };
}

export function scoreNicheFromSearch(
  seedTopic: string,
  searchResults: VideoDetails[],
): {
  niche: string;
  overallScore: number;
  demandScore: number;
  competitionScore: number;
  gapScore: number;
  monetizationScore: number;
  confidence: string;
  evidence: string[];
  recommendedAngles: string[];
} {
  if (searchResults.length === 0) {
    return {
      niche: seedTopic,
      overallScore: 0,
      demandScore: 0,
      competitionScore: 0,
      gapScore: 0,
      monetizationScore: 0,
      confidence: "low",
      evidence: ["No search results found for seed topic"],
      recommendedAngles: [],
    };
  }

  const views = searchResults.map((v) => v.statistics.viewCount);
  const avgViews = views.reduce((a, b) => a + b, 0) / views.length;
  const maxViews = Math.max(...views);
  const uniqueChannels = new Set(searchResults.map((v) => v.channelId)).size;

  const demandScore = Math.min(100, Math.round((avgViews / 10000) * 50 + 30));
  const competitionScore = Math.min(
    100,
    Math.round((uniqueChannels / searchResults.length) * 80 + 20),
  );
  const gapScore = Math.min(
    100,
    Math.round(
      searchResults.filter((v) => v.statistics.viewCount > avgViews * 1.5).length *
        15 +
        40,
    ),
  );

  const monetizationKeywords = [
    "review",
    "best",
    "tool",
    "software",
    "course",
    "buy",
    "affiliate",
    "business",
    "money",
  ];
  const monetizationHits = searchResults.filter((v) =>
    monetizationKeywords.some(
      (kw) =>
        v.title.toLowerCase().includes(kw) ||
        v.description.toLowerCase().includes(kw),
    ),
  ).length;
  const monetizationScore = Math.min(
    100,
    Math.round((monetizationHits / searchResults.length) * 100),
  );

  const overallScore = Math.round(
    demandScore * 0.3 +
      (100 - competitionScore) * 0.25 +
      gapScore * 0.25 +
      monetizationScore * 0.2,
  );

  const evidence: string[] = [
    `Average views of top results: ${Math.round(avgViews).toLocaleString()}`,
    `${uniqueChannels} unique channels in sample of ${searchResults.length} videos`,
    `Highest view count in sample: ${maxViews.toLocaleString()}`,
  ];

  if (avgViews > 50000) {
    evidence.push("Strong view counts suggest active audience demand");
  }

  const recommendedAngles = [
    `${seedTopic} for beginners`,
    `${seedTopic} step-by-step tutorial`,
    `${seedTopic} mistakes to avoid`,
  ];

  return {
    niche: seedTopic,
    overallScore,
    demandScore,
    competitionScore,
    gapScore,
    monetizationScore,
    confidence: searchResults.length >= 10 ? "medium" : "low",
    evidence,
    recommendedAngles,
  };
}

export function analyzeTranscript(text: string) {
  const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  const words = text.split(/\s+/).filter(Boolean);
  const first150Words = words.slice(0, 150).join(" ");

  const questions = sentences.filter((s) => s.includes("?"));
  const ctas = sentences.filter((s) =>
    /\b(subscribe|like|comment|follow|check out|link|download|sign up|join)\b/i.test(s),
  );

  const fillerPhrases = ["you know", "kind of", "sort of", "basically", "literally"];
  const fillerCount = fillerPhrases.reduce(
    (count, phrase) =>
      count + (text.toLowerCase().match(new RegExp(phrase, "g"))?.length ?? 0),
    0,
  );

  return {
    wordCount: words.length,
    sentenceCount: sentences.length,
    estimatedDurationMinutes: Math.round(words.length / 150),
    hook: {
      first150Words,
      hasQuestion: questions.length > 0 && text.indexOf("?") < 300,
      clarity: first150Words.split(/\s+/).length >= 20 ? "adequate" : "short",
    },
    structure: {
      introWordEstimate: Math.min(words.length, 200),
      sectionEstimate: Math.max(1, Math.floor(sentences.length / 8)),
      ctaCount: ctas.length,
      ctaPlacements: ctas.length > 0 ? ["detected in transcript"] : [],
    },
    retentionRisks:
      fillerCount > 5
        ? [`High filler phrase usage (${fillerCount} instances)`]
        : [],
    clarity: {
      avgSentenceLength:
        sentences.length > 0
          ? Math.round(words.length / sentences.length)
          : 0,
      fillerCount,
    },
  };
}

export function analyzeTitle(title: string) {
  const length = title.length;
  const hasNumber = /\d/.test(title);
  const hasQuestion = title.includes("?");
  const hasEmotionalWords = /\b(shocking|secret|best|worst|never|always|ultimate|proven)\b/i.test(
    title,
  );

  let score = 50;
  if (length >= 40 && length <= 70) score += 15;
  else if (length < 30 || length > 90) score -= 10;
  if (hasNumber) score += 10;
  if (hasQuestion) score += 8;
  if (hasEmotionalWords) score += 7;

  const formulas: string[] = [];
  if (hasQuestion) formulas.push("question");
  if (hasNumber) formulas.push("number");
  if (/how to/i.test(title)) formulas.push("how-to");
  if (/vs\.?/i.test(title)) formulas.push("comparison");

  return {
    title,
    score: Math.min(100, Math.max(0, score)),
    length,
    clarity: length <= 70 ? "good" : "may truncate on mobile",
    curiosity: hasQuestion || hasEmotionalWords ? "moderate-high" : "moderate",
    detectedFormulas: formulas,
  };
}
