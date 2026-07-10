import type { VideoDetails } from "../youtube/videoService.js";
import { scoreNicheFromSearch } from "./channelAnalyzer.js";
import { researchKeyword, type ChannelComparisonEntry } from "./researchAnalyzer.js";

export interface NicheGap {
  topic: string;
  demandScore: number;
  supplyScore: number;
  gapScore: number;
  evidence: string;
  suggestedAngle: string;
}

export function scoreNiche(
  niche: string,
  videos: VideoDetails[],
) {
  const base = scoreNicheFromSearch(niche, videos);
  const keyword = researchKeyword(niche, videos);

  return {
    niche,
    overallScore: base.overallScore,
    demandScore: base.demandScore,
    competitionScore: base.competitionScore,
    gapScore: base.gapScore,
    monetizationScore: base.monetizationScore,
    keywordScore: keyword.overallScore,
    evergreenPotential: estimateEvergreen(videos),
    newChannelOpportunity: estimateNewChannelOpportunity(videos),
    confidence: base.confidence,
    evidence: [...base.evidence, ...keyword.competition.note ? [keyword.competition.note] : []],
    recommendedAngles: base.recommendedAngles,
    relatedKeywords: keyword.relatedKeywords.slice(0, 8),
  };
}

function estimateEvergreen(videos: VideoDetails[]): number {
  const oldVideos = videos.filter((v) => {
    const ageDays = (Date.now() - new Date(v.publishedAt).getTime()) / 86400000;
    return ageDays > 365;
  });
  if (oldVideos.length === 0) return 50;
  const avgOldViews =
    oldVideos.reduce((s, v) => s + v.statistics.viewCount, 0) / oldVideos.length;
  return Math.min(100, Math.round((avgOldViews / 50000) * 60 + 20));
}

function estimateNewChannelOpportunity(videos: VideoDetails[]): number {
  const smallChannelWins = videos.filter(
    (v) => v.statistics.viewCount > 10000,
  ).length;
  const uniqueChannels = new Set(videos.map((v) => v.channelId)).size;
  const diversity = uniqueChannels / Math.max(videos.length, 1);
  return Math.min(100, Math.round(diversity * 50 + smallChannelWins * 5));
}

export function mapCompetitors(
  keyword: string,
  videos: VideoDetails[],
): Array<{
  channelId: string;
  channelTitle: string;
  videoCount: number;
  totalViews: number;
  medianViews: number;
  topVideo: { videoId: string; title: string; views: number };
}> {
  const byChannel = new Map<
    string,
    { channelTitle: string; videos: VideoDetails[] }
  >();

  for (const video of videos) {
    const existing = byChannel.get(video.channelId) ?? {
      channelTitle: video.channelTitle,
      videos: [],
    };
    existing.videos.push(video);
    byChannel.set(video.channelId, existing);
  }

  return [...byChannel.entries()]
    .map(([channelId, data]) => {
      const views = data.videos.map((v) => v.statistics.viewCount).sort((a, b) => a - b);
      const medianViews =
        views.length > 0 ? views[Math.floor(views.length / 2)]! : 0;
      const top = [...data.videos].sort(
        (a, b) => b.statistics.viewCount - a.statistics.viewCount,
      )[0]!;

      return {
        channelId,
        channelTitle: data.channelTitle,
        videoCount: data.videos.length,
        totalViews: views.reduce((a, b) => a + b, 0),
        medianViews,
        topVideo: {
          videoId: top.videoId,
          title: top.title,
          views: top.statistics.viewCount,
        },
      };
    })
    .sort((a, b) => b.totalViews - a.totalViews);
}

export function findNicheGaps(
  seedTopics: string[],
  topicVideos: Map<string, VideoDetails[]>,
): NicheGap[] {
  const gaps: NicheGap[] = [];

  for (const topic of seedTopics) {
    const videos = topicVideos.get(topic) ?? [];
    if (videos.length === 0) continue;

    const views = videos.map((v) => v.statistics.viewCount);
    const avgViews = views.reduce((a, b) => a + b, 0) / views.length;
    const uniqueChannels = new Set(videos.map((v) => v.channelId)).size;

    const demandScore = Math.min(100, Math.round((avgViews / 20000) * 70 + 20));
    const supplyScore = Math.min(
      100,
      Math.round((videos.length / 20) * 40 + (uniqueChannels / videos.length) * 60),
    );
    const gapScore = Math.round(demandScore * 0.6 + (100 - supplyScore) * 0.4);

    const lowPerformers = videos.filter((v) => v.statistics.viewCount < avgViews * 0.5);
    const evidence =
      lowPerformers.length > videos.length * 0.4
        ? "Many ranking videos underperform — room for better packaging"
        : "Strong incumbents dominate; differentiation required";

    gaps.push({
      topic,
      demandScore,
      supplyScore,
      gapScore,
      evidence,
      suggestedAngle: `${topic} for beginners — step-by-step`,
    });
  }

  return gaps.sort((a, b) => b.gapScore - a.gapScore);
}

export interface TopicCluster {
  clusterId: string;
  label: string;
  videoCount: number;
  totalViews: number;
  medianViews: number;
  videos: Array<{ videoId: string; title: string; views: number }>;
}

const CLUSTER_SEEDS: Array<{ id: string; label: string; terms: string[] }> = [
  { id: "tutorial", label: "Tutorials & How-To", terms: ["how", "tutorial", "guide", "step", "learn"] },
  { id: "review", label: "Reviews & Comparisons", terms: ["review", "vs", "compare", "best", "top"] },
  { id: "news", label: "News & Updates", terms: ["news", "update", "new", "announced", "leak"] },
  { id: "entertainment", label: "Entertainment", terms: ["funny", "react", "challenge", "story", "drama"] },
  { id: "business", label: "Business & Money", terms: ["money", "business", "income", "profit", "startup"] },
  { id: "tech", label: "Tech & Tools", terms: ["ai", "app", "software", "tool", "tech", "code"] },
];

export function clusterVideosByTopic(videos: VideoDetails[]): TopicCluster[] {
  const clusters = new Map<string, TopicCluster>();

  for (const seed of CLUSTER_SEEDS) {
    clusters.set(seed.id, {
      clusterId: seed.id,
      label: seed.label,
      videoCount: 0,
      totalViews: 0,
      medianViews: 0,
      videos: [],
    });
  }

  const uncategorized: VideoDetails[] = [];

  for (const video of videos) {
    const text = `${video.title} ${video.description}`.toLowerCase();
    let matched = false;

    for (const seed of CLUSTER_SEEDS) {
      if (seed.terms.some((term) => text.includes(term))) {
        const cluster = clusters.get(seed.id)!;
        cluster.videos.push({
          videoId: video.videoId,
          title: video.title,
          views: video.statistics.viewCount,
        });
        cluster.videoCount += 1;
        cluster.totalViews += video.statistics.viewCount;
        matched = true;
        break;
      }
    }
    if (!matched) uncategorized.push(video);
  }

  if (uncategorized.length > 0) {
    clusters.set("other", {
      clusterId: "other",
      label: "Other",
      videoCount: uncategorized.length,
      totalViews: uncategorized.reduce((s, v) => s + v.statistics.viewCount, 0),
      medianViews: 0,
      videos: uncategorized.map((v) => ({
        videoId: v.videoId,
        title: v.title,
        views: v.statistics.viewCount,
      })),
    });
  }

  for (const cluster of clusters.values()) {
    if (cluster.videoCount > 0) {
      const views = cluster.videos.map((v) => v.views).sort((a, b) => a - b);
      cluster.medianViews = views[Math.floor(views.length / 2)] ?? 0;
      cluster.videos.sort((a, b) => b.views - a.views);
      cluster.videos = cluster.videos.slice(0, 5);
    }
  }

  return [...clusters.values()]
    .filter((c) => c.videoCount > 0)
    .sort((a, b) => b.totalViews - a.totalViews);
}

export function summarizeTranscript(text: string) {
  const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 10);
  const words = text.split(/\s+/).filter(Boolean);

  const shortSummary = sentences.slice(0, 2).join(". ").trim();
  const detailedSummary = sentences.slice(0, 8).join(". ").trim();

  const questions = sentences.filter((s) => s.includes("?"));
  const claims = sentences.filter((s) =>
    /\b(is|are|will|can|should|must|always|never)\b/i.test(s),
  );

  return {
    wordCount: words.length,
    estimatedDurationMinutes: Math.round(words.length / 150),
    shortSummary: shortSummary || text.slice(0, 200),
    detailedSummary: detailedSummary || text.slice(0, 600),
    keyClaims: claims.slice(0, 5).map((s) => s.trim()),
    questionsRaised: questions.slice(0, 5).map((s) => s.trim()),
    provenance: "provided_text",
  };
}

export function buildCompetitorReport(
  comparison: { channels: ChannelComparisonEntry[]; winnerByMetric: Record<string, string> },
  keywordResearch?: ReturnType<typeof researchKeyword>,
) {
  const leader = [...comparison.channels].sort(
    (a, b) => b.medianViews - a.medianViews,
  )[0];

  const insights: string[] = [];
  if (leader) {
    insights.push(`${leader.channelTitle} leads on median views (${leader.medianViews.toLocaleString()})`);
  }
  const cadenceLeader = comparison.winnerByMetric.videosPerWeek;
  if (cadenceLeader) {
    insights.push(`${cadenceLeader} has the strongest upload cadence`);
  }
  const engagementLeader = comparison.winnerByMetric.averageEngagementRate;
  if (engagementLeader) {
    insights.push(`${engagementLeader} leads on engagement rate`);
  }

  const recommendations: string[] = [];
  const avgCadence =
    comparison.channels.reduce((s, c) => s + c.videosPerWeek, 0) /
    comparison.channels.length;
  if (avgCadence > 2) {
    recommendations.push("Niche expects 2+ uploads/week to stay competitive");
  }
  recommendations.push("Study outlier videos from the median views leader");
  if (keywordResearch && keywordResearch.overallScore >= 60) {
    recommendations.push(`Target keyword "${keywordResearch.keyword}" (${keywordResearch.overallBracket} opportunity)`);
  }

  return {
    comparison,
    keywordContext: keywordResearch ?? null,
    insights,
    recommendations,
    reportGeneratedAt: new Date().toISOString(),
  };
}
