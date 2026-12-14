import type { ChannelProfile } from "../youtube/channelService.js";
import type { VideoDetails } from "../youtube/videoService.js";
import type { DemandSignal } from "../youtube/suggestService.js";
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

type Bracket = "low" | "medium" | "high" | "very_high";

export interface KeywordResearchExtras {
  /** Subscriber counts keyed by channelId (from channels.list, 1 unit per 50). */
  channelSubscribers?: Map<string, number>;
  /** Autocomplete demand measurement; null when autocomplete was unavailable. */
  demand?: DemandSignal | null;
  /** Raw autocomplete suggestions for the keyword. */
  suggestions?: string[];
}

export interface KeywordResearchResult {
  keyword: string;
  overallScore: number;
  overallBracket: Bracket;
  demand: {
    score: number;
    bracket: Bracket;
    autocomplete: DemandSignal | null;
    medianViews: number;
    medianViewsPerDay: number;
    resultsOver100kViews: number;
    note: string;
  };
  competition: {
    score: number;
    bracket: Bracket;
    uniqueChannels: number;
    totalResults: number;
    medianChannelSubscribers: number | null;
    smallChannelShare: number | null;
    medianResultAgeDays: number;
    note: string;
  };
  /** Plain-language explanation of every component of the score. */
  scoreBreakdown: string[];
  topVideos: Array<{
    videoId: string;
    title: string;
    channelTitle: string;
    views: number;
    viewsPerHour: number;
    channelSubscribers: number | null;
    publishedAt: string;
  }>;
  searchSuggestions: string[];
  relatedKeywords: Array<{ keyword: string; count: number }>;
  matchingTerms: Array<{ term: string; count: number }>;
  questions: Array<{ title: string; videoId?: string; source: "autocomplete" | "video_title" }>;
  confidence: "low" | "medium" | "high";
}

const SMALL_CHANNEL_SUBSCRIBERS = 100_000;

/** Map a value onto 0-100 on a log10 scale between lo and hi (both > 0). */
function logScale(value: number, lo: number, hi: number): number {
  if (value <= lo) return 0;
  if (value >= hi) return 100;
  return Math.round(((Math.log10(value) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))) * 100);
}

export function researchKeyword(
  keyword: string,
  videos: VideoDetails[],
  extras: KeywordResearchExtras = {},
): KeywordResearchResult {
  const demandSignal = extras.demand ?? null;
  const suggestions = (extras.suggestions ?? []).filter(
    (s) => s !== keyword.trim().toLowerCase(),
  );
  const suggestionQuestions = suggestions
    .filter((s) => /^(how|what|why|can|is|when|where|which|who|do|does|should)\b/.test(s))
    .map((title) => ({ title, source: "autocomplete" as const }));

  if (videos.length === 0) {
    const score = demandSignal ? Math.round(demandSignal.score * 0.55 + 100 * 0.45) : 0;
    return {
      keyword,
      overallScore: score,
      overallBracket: bracketLabel(score),
      demand: {
        score: demandSignal?.score ?? 0,
        bracket: bracketLabel(demandSignal?.score ?? 0),
        autocomplete: demandSignal,
        medianViews: 0,
        medianViewsPerDay: 0,
        resultsOver100kViews: 0,
        note: "No search results found",
      },
      competition: {
        score: 0,
        bracket: "low",
        uniqueChannels: 0,
        totalResults: 0,
        medianChannelSubscribers: null,
        smallChannelShare: null,
        medianResultAgeDays: 0,
        note: "No competing videos found",
      },
      scoreBreakdown: ["No videos returned for this keyword; only autocomplete demand is available."],
      topVideos: [],
      searchSuggestions: suggestions.slice(0, 15),
      relatedKeywords: [],
      matchingTerms: [],
      questions: suggestionQuestions.slice(0, 8),
      confidence: "low",
    };
  }

  const breakdown: string[] = [];
  const views = videos.map((v) => v.statistics.viewCount);
  const medianViews = median(views);
  const medianVpd = median(videos.map((v) => viewsPerDay(v.statistics.viewCount, v.publishedAt)));
  const over100k = views.filter((v) => v >= 100_000).length;
  const uniqueChannels = new Set(videos.map((v) => v.channelId)).size;
  const medianAgeDays = Math.round(median(videos.map((v) => daysSince(v.publishedAt))));

  // --- Demand: what viewers watch + what they type -------------------------
  const viewDemand = logScale(medianViews, 1_000, 1_000_000);
  breakdown.push(
    `View demand ${viewDemand}/100: top results have a median of ${Math.round(medianViews).toLocaleString()} views (log scale, 1k = 0, 1M = 100).`,
  );
  let demandScore = viewDemand;
  if (demandSignal) {
    demandScore = Math.round(viewDemand * 0.5 + demandSignal.score * 0.5);
    breakdown.push(`Autocomplete demand ${demandSignal.score}/100: ${demandSignal.interpretation}`);
  } else {
    breakdown.push("Autocomplete unavailable; demand is based on views only.");
  }

  // --- Competition: who ranks, and how entrenched they are -----------------
  const subs = extras.channelSubscribers;
  const subsForResults = subs
    ? videos.map((v) => subs.get(v.channelId)).filter((n): n is number => typeof n === "number")
    : [];
  let competitionScore: number;
  let medianSubs: number | null = null;
  let smallShare: number | null = null;
  let competitionNote: string;

  if (subsForResults.length >= Math.min(3, videos.length)) {
    medianSubs = median(subsForResults);
    smallShare =
      Math.round(
        (subsForResults.filter((n) => n < SMALL_CHANNEL_SUBSCRIBERS).length / subsForResults.length) * 100,
      ) / 100;
    const sizePart = logScale(medianSubs, 1_000, 10_000_000);
    competitionScore = Math.round(sizePart * 0.6 + (1 - smallShare) * 100 * 0.4);
    breakdown.push(
      `Competition ${competitionScore}/100: ranking channels have a median of ${Math.round(medianSubs).toLocaleString()} subscribers; ${Math.round(smallShare * 100)}% are under ${SMALL_CHANNEL_SUBSCRIBERS.toLocaleString()}.`,
    );
    competitionNote = "Based on subscriber counts of channels that rank for this keyword";
  } else {
    competitionScore = logScale(medianViews, 5_000, 5_000_000);
    breakdown.push(
      `Competition ${competitionScore}/100: estimated from result views because channel sizes were unavailable.`,
    );
    competitionNote = "Proxy from result views; channel subscriber data unavailable";
  }

  if (medianAgeDays > 730) {
    competitionScore = Math.max(0, competitionScore - 10);
    breakdown.push(
      `Freshness gap: median top result is ${medianAgeDays} days old, so a newer video can compete (-10 competition).`,
    );
  }

  const overallScore = Math.round(demandScore * 0.55 + (100 - competitionScore) * 0.45);
  breakdown.push(
    `Overall ${overallScore}/100 = 55% demand (${demandScore}) + 45% inverse competition (${100 - competitionScore}).`,
  );

  // --- Related terms ---------------------------------------------------------
  const relatedCounts = new Map<string, number>();
  const matchingCounts = new Map<string, number>();
  const keywordLower = keyword.toLowerCase();
  const keywordParts = keywordLower.split(/\s+/).filter(Boolean);

  for (const video of videos) {
    for (const word of extractTitleWords(video.title)) {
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
    .map(([kw, count]) => ({ keyword: kw, count }));

  const matchingTerms = [...matchingCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([term, count]) => ({ term, count }));

  const titleQuestions = videos
    .filter((v) => v.title.includes("?"))
    .map((v) => ({ title: v.title, videoId: v.videoId, source: "video_title" as const }));
  const questions = [...suggestionQuestions, ...titleQuestions].slice(0, 10);

  const topVideos = [...videos]
    .sort((a, b) => b.statistics.viewCount - a.statistics.viewCount)
    .slice(0, 5)
    .map((v) => ({
      videoId: v.videoId,
      title: v.title,
      channelTitle: v.channelTitle,
      views: v.statistics.viewCount,
      viewsPerHour: Math.round(viewsPerHour(v.statistics.viewCount, v.publishedAt) * 10) / 10,
      channelSubscribers: subs?.get(v.channelId) ?? null,
      publishedAt: v.publishedAt,
    }));

  const signalsAvailable = (demandSignal ? 1 : 0) + (medianSubs !== null ? 1 : 0);
  const confidence: KeywordResearchResult["confidence"] =
    videos.length >= 15 && signalsAvailable === 2
      ? "high"
      : videos.length >= 10
        ? "medium"
        : "low";

  return {
    keyword,
    overallScore,
    overallBracket: bracketLabel(overallScore),
    demand: {
      score: demandScore,
      bracket: bracketLabel(demandScore),
      autocomplete: demandSignal,
      medianViews: Math.round(medianViews),
      medianViewsPerDay: Math.round(medianVpd),
      resultsOver100kViews: over100k,
      note: "Measured from YouTube autocomplete and top-result views. YouTube does not publish search volume; no monthly-search estimate is given.",
    },
    competition: {
      score: competitionScore,
      bracket: bracketLabel(competitionScore),
      uniqueChannels,
      totalResults: videos.length,
      medianChannelSubscribers: medianSubs === null ? null : Math.round(medianSubs),
      smallChannelShare: smallShare,
      medianResultAgeDays: medianAgeDays,
      note: competitionNote,
    },
    scoreBreakdown: breakdown,
    topVideos,
    searchSuggestions: suggestions.slice(0, 15),
    relatedKeywords,
    matchingTerms,
    questions,
    confidence,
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
  baselineSource: "channel_median" | "sample_median" | "provided";
  publishedAt: string;
  reason: string;
}

export function findOutliers(
  videos: VideoDetails[],
  options: {
    minOutlierScore?: number;
    baselineViews?: number;
    /** Typical views for a video's channel and format (see buildChannelBaselines). */
    channelBaseline?: (video: VideoDetails) => number | undefined;
  } = {},
): OutlierVideo[] {
  const minScore = options.minOutlierScore ?? 2;
  const sampleMedian = median(videos.map((v) => v.statistics.viewCount));

  return videos
    .map((video) => {
      let baseline: number;
      let baselineSource: OutlierVideo["baselineSource"];
      const channelBaseline = options.channelBaseline?.(video);
      if (options.baselineViews !== undefined) {
        baseline = options.baselineViews;
        baselineSource = "provided";
      } else if (channelBaseline !== undefined && channelBaseline > 0) {
        baseline = channelBaseline;
        baselineSource = "channel_median";
      } else {
        baseline = sampleMedian;
        baselineSource = "sample_median";
      }
      return {
        video,
        baseline,
        baselineSource,
        outlierScore: baseline > 0 ? video.statistics.viewCount / baseline : 0,
      };
    })
    .filter(({ outlierScore }) => outlierScore >= minScore)
    .sort((a, b) => b.outlierScore - a.outlierScore)
    .map(({ video, outlierScore, baseline, baselineSource }) => {
      const score = Math.round(outlierScore * 100) / 100;
      const label =
        baselineSource === "channel_median"
          ? `this channel's median (${Math.round(baseline).toLocaleString()} views)`
          : `baseline (${Math.round(baseline).toLocaleString()} views)`;
      return {
        videoId: video.videoId,
        title: video.title,
        channelId: video.channelId,
        channelTitle: video.channelTitle,
        views: video.statistics.viewCount,
        outlierScore: score,
        viewsPerHour: Math.round(
          viewsPerHour(video.statistics.viewCount, video.publishedAt) * 10,
        ) / 10,
        baselineViews: Math.round(baseline),
        baselineSource,
        publishedAt: video.publishedAt,
        reason: `${score}x ${label}`,
      };
    });
}

/** Shorts can be up to 3 minutes; anything longer is long-form. */
export const SHORT_MAX_SECONDS = 180;
const MIN_BASELINE_AGE_DAYS = 7;
const MIN_BASELINE_SAMPLES = 3;

export function videoFormat(video: VideoDetails): "short" | "long" {
  return video.durationSeconds > 0 && video.durationSeconds <= SHORT_MAX_SECONDS ? "short" : "long";
}

/**
 * Build per-channel, per-format median views from a channel's uploads.
 * Uploads younger than 7 days are excluded (they have not finished
 * accumulating views) unless that would leave too few samples. If a format
 * has too few samples, the channel's overall median is used instead.
 */
export function buildChannelBaselines(
  uploads: VideoDetails[],
): (video: VideoDetails) => number | undefined {
  const byChannel = new Map<string, VideoDetails[]>();
  for (const v of uploads) {
    const list = byChannel.get(v.channelId) ?? [];
    list.push(v);
    byChannel.set(v.channelId, list);
  }

  const table = new Map<string, number>();
  for (const [channelId, list] of byChannel) {
    const mature = list.filter((v) => daysSince(v.publishedAt) >= MIN_BASELINE_AGE_DAYS);
    const pool = mature.length >= MIN_BASELINE_SAMPLES ? mature : list;
    if (pool.length > 0) {
      table.set(`${channelId}:all`, median(pool.map((v) => v.statistics.viewCount)));
    }
    for (const format of ["short", "long"] as const) {
      const ofFormat = pool.filter((v) => videoFormat(v) === format);
      if (ofFormat.length >= MIN_BASELINE_SAMPLES) {
        table.set(`${channelId}:${format}`, median(ofFormat.map((v) => v.statistics.viewCount)));
      }
    }
  }

  return (video) =>
    table.get(`${video.channelId}:${videoFormat(video)}`) ?? table.get(`${video.channelId}:all`);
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
