import { getTranscriptModes, loadEnv } from "../config/env.js";
import { SCHEMA_VERSION } from "../config/defaults.js";
import { auditChannel, analyzeTitle, analyzeTranscript, scoreNicheFromSearch } from "../analysis/channelAnalyzer.js";
import {
  buildChannelBaselines,
  compareChannels,
  computeVph,
  extractTopicTerms,
  findOutliers,
  rankTrendingVideos,
  researchKeyword,
  scoreSimilarChannels,
} from "../analysis/researchAnalyzer.js";
import { getCache } from "../storage/cache.js";
import { getQuotaTracker } from "../youtube/quotaTracker.js";
import {
  analyzeComments,
  findContentIdeasFromComments,
} from "../analysis/commentAnalyzer.js";
import {
  buildCompetitorReport,
  clusterVideosByTopic,
  findNicheGaps,
  mapCompetitors,
  scoreNiche,
  summarizeTranscript,
} from "../analysis/nicheAnalyzer.js";
import {
  analyzeDescription,
  detectTitleFormulas,
  recommendTagsFromVideos,
} from "../analysis/packagingAnalyzer.js";
import { getChannelService } from "../youtube/channelService.js";
import { getCommentService } from "../youtube/commentService.js";
import { getVideoService } from "../youtube/videoService.js";
import type { VideoDetails } from "../youtube/videoService.js";
import { getYouTubeClient } from "../youtube/youtubeClient.js";
import { getSuggestService } from "../youtube/suggestService.js";
import type { DemandSignal } from "../youtube/suggestService.js";
import {
  extractHook,
  formatTimestamp,
  getTranscriptService,
} from "../youtube/transcriptService.js";
import { median } from "../utils/duration.js";
import {
  AppError,
  createSource,
  createToolResponse,
  formatToolResult,
} from "../utils/response.js";
import { ZodError } from "zod";
import { formatZodError } from "./schemaUtils.js";
import {
  channelGetPlaylistsInput,
  channelGetProfileInput,
  channelGetUploadsInput,
  channelResolveInput,
  commentsAnalyzeInput,
  commentsFindContentIdeasInput,
  commentsListInput,
  competitorCompareInput,
  competitorSimilarChannelsInput,
  keywordResearchInput,
  keywordSuggestionsInput,
  nicheFindGapsInput,
  nicheFindInput,
  nicheMapCompetitorsInput,
  nicheScoreInput,
  packagingAnalyzeDescriptionInput,
  packagingAnalyzeTitleInput,
  packagingDetectFormulasInput,
  packagingRecommendedTagsInput,
  recencyToPublishedAfter,
  strategyChannelAuditInput,
  strategyCompetitorReportInput,
  thumbnailGetInput,
  transcriptAnalyzeInput,
  transcriptGetInput,
  transcriptSummarizeInput,
  trendingVideosInput,
  videoBatchGetDetailsInput,
  videoFindOutliersInput,
  videoGetDetailsInput,
  videoMostViewedInput,
  videoPerformanceSnapshotInput,
  videoSearchInput,
  videoTopicClusterInput,
  videoVphInput,
} from "./schemas.js";

function textResult(text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    ...(isError ? { isError: true as const } : {}),
  };
}

function handleError(error: unknown) {
  if (error instanceof ZodError) {
    return textResult(
      JSON.stringify({
        error: {
          code: "VALIDATION_ERROR",
          message: formatZodError(error),
          retryable: false,
          details: error.flatten(),
        },
      }),
      true,
    );
  }

  if (error instanceof AppError) {
    return textResult(JSON.stringify({ error: error.error }, null, 2), true);
  }

  const message = error instanceof Error ? error.message : String(error);
  const code = message.startsWith("QUOTA_EXCEEDED")
    ? "QUOTA_EXCEEDED"
    : "INTERNAL_ERROR";

  return textResult(
    JSON.stringify(
      {
        error: {
          code,
          message,
          retryable: code === "QUOTA_EXCEEDED",
        },
      },
      null,
      2,
    ),
    true,
  );
}

export async function handleToolCall(
  name: string,
  args: Record<string, unknown>,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    switch (resolveToolName(name)) {
      case "youtube.healthcheck":
        return await healthcheck();
      case "youtube.auth.status":
        return authStatus();
      case "youtube.quota.status":
        return quotaStatus();
      case "youtube.cache.status":
        return cacheStatus();
      case "youtube.channel.resolve":
        return await channelResolve(args);
      case "youtube.channel.get_profile":
        return await channelGetProfile(args);
      case "youtube.channel.get_uploads":
        return await channelGetUploads(args);
      case "youtube.video.get_details":
        return await videoGetDetails(args);
      case "youtube.video.batch_get_details":
        return await videoBatchGetDetails(args);
      case "youtube.video.search":
        return await videoSearch(args);
      case "youtube.video.performance_snapshot":
        return await videoPerformanceSnapshot(args);
      case "youtube.thumbnail.get":
        return await thumbnailGet(args);
      case "youtube.strategy.channel_audit":
        return await strategyChannelAudit(args);
      case "youtube.niche.find":
        return await nicheFind(args);
      case "youtube.transcript.get":
        return await transcriptGet(args);
      case "youtube.transcript.analyze":
        return await transcriptAnalyze(args);
      case "youtube.packaging.analyze_title":
        return packagingAnalyzeTitle(args);
      case "youtube.keyword.research":
        return await keywordResearch(args);
      case "youtube.keyword.suggestions":
        return await keywordSuggestions(args);
      case "youtube.video.vph":
        return await videoVph(args);
      case "youtube.video.find_outliers":
        return await videoFindOutliers(args);
      case "youtube.competitor.compare":
        return await competitorCompare(args);
      case "youtube.competitor.similar_channels":
        return await competitorSimilarChannels(args);
      case "youtube.trending.videos":
        return await trendingVideos(args);
      case "youtube.comments.list":
        return await commentsList(args);
      case "youtube.comments.analyze":
        return await commentsAnalyze(args);
      case "youtube.comments.find_content_ideas":
        return await commentsFindContentIdeas(args);
      case "youtube.packaging.analyze_description":
        return await packagingAnalyzeDescription(args);
      case "youtube.packaging.recommended_tags":
        return await packagingRecommendedTags(args);
      case "youtube.packaging.detect_formulas":
        return await packagingDetectFormulas(args);
      case "youtube.video.topic_cluster":
        return await videoTopicCluster(args);
      case "youtube.video.most_viewed":
        return await videoMostViewed(args);
      case "youtube.niche.score":
        return await nicheScore(args);
      case "youtube.niche.map_competitors":
        return await nicheMapCompetitors(args);
      case "youtube.niche.find_gaps":
        return await nicheFindGapsHandler(args);
      case "youtube.strategy.competitor_report":
        return await strategyCompetitorReport(args);
      case "youtube.channel.get_playlists":
        return await channelGetPlaylists(args);
      case "youtube.transcript.summarize":
        return await transcriptSummarize(args);
      default:
        return textResult(
          JSON.stringify({
            error: {
              code: "UNKNOWN_TOOL",
              message: `Unknown tool: ${name}`,
              retryable: false,
            },
          }),
          true,
        );
    }
  } catch (error) {
    return handleError(error);
  }
}

async function healthcheck() {
  const env = loadEnv();
  const client = getYouTubeClient();
  let apiReachable = false;
  let latencyMs = 0;
  const warnings: string[] = [];

  try {
    const result = await client.healthcheck();
    apiReachable = result.ok;
    latencyMs = result.latencyMs;
  } catch {
    warnings.push("YouTube API health check failed");
  }

  const response = createToolResponse(
    {
      status: apiReachable ? "ready" : "degraded",
      schemaVersion: SCHEMA_VERSION,
      toolCount: TOOL_DEFINITIONS.length,
      dependencies: {
        youtubeApi: apiReachable ? "reachable" : "unreachable",
        cache: "sqlite",
        oauth: env.GOOGLE_CLIENT_ID ? "configured" : "not_configured",
      },
      latencyMs,
    },
    apiReachable
      ? `YouTube MCP server ready (API latency ${latencyMs}ms)`
      : "Server running but YouTube API unreachable",
    [createSource("healthcheck", { endpoint: "videoCategories.list" })],
    warnings,
  );

  return textResult(formatToolResult(response));
}

function authStatus() {
  const env = loadEnv();
  const response = createToolResponse(
    {
      apiKeyConfigured: Boolean(env.YOUTUBE_API_KEY),
      oauthConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      transcriptModes: getTranscriptModes(),
      publicTranscriptAdapterEnabled: env.PUBLIC_TRANSCRIPT_ADAPTER_ENABLED,
    },
    env.YOUTUBE_API_KEY
      ? "API key configured; OAuth optional for owner caption access"
      : "API key missing",
    [createSource("config")],
    env.YOUTUBE_API_KEY ? [] : ["YOUTUBE_API_KEY is not set"],
  );
  return textResult(formatToolResult(response));
}

function quotaStatus() {
  const status = getQuotaTracker().getStatus();
  const response = createToolResponse(
    status,
    `Quota: ${status.usedToday}/${status.dailyLimit} units used today (${status.remaining} remaining)`,
    [createSource("quota_tracker")],
    status.remaining < 500 ? ["Quota running low for today"] : [],
  );
  return textResult(formatToolResult(response));
}

function cacheStatus() {
  const stats = getCache().getStats();
  const response = createToolResponse(
    stats,
    `Cache: ${stats.totalEntries} entries, ${Math.round(stats.hitRate * 100)}% hit rate`,
    [createSource("cache")],
    stats.staleEntries > 0
      ? [`${stats.staleEntries} stale cache entries present`]
      : [],
  );
  return textResult(formatToolResult(response));
}

async function channelResolve(args: Record<string, unknown>) {
  const input = channelResolveInput.parse(args);
  const resolved = await getChannelService().resolve(input.input);
  const response = createToolResponse(
    resolved,
    `Resolved channel: ${resolved.title ?? resolved.channelId}`,
    [
      createSource("youtube_api", {
        endpoint: "channels.list / search.list",
        url: resolved.url,
      }),
    ],
  );
  return textResult(formatToolResult(response));
}

async function channelGetProfile(args: Record<string, unknown>) {
  const input = channelGetProfileInput.parse(args);
  const resolved = await getChannelService().resolve(input.channel);
  const profile = await getChannelService().getProfile(
    resolved.channelId,
    input.forceRefresh,
  );

  const warnings: string[] = [];
  if (profile.statistics.hiddenSubscriberCount) {
    warnings.push("Subscriber count is hidden for this channel");
  }

  const response = createToolResponse(
    profile,
    `Channel profile: ${profile.title} (${profile.statistics.videoCount ?? "?"} videos)`,
    [
      createSource("youtube_api", {
        endpoint: "channels.list",
        url: resolved.url,
      }),
    ],
    warnings,
  );
  return textResult(formatToolResult(response));
}

async function channelGetUploads(args: Record<string, unknown>) {
  const input = channelGetUploadsInput.parse(args);
  const resolved = await getChannelService().resolve(input.channel);
  const uploads = await getChannelService().getUploads(resolved.channelId, {
    maxResults: input.maxResults,
    pageToken: input.pageToken,
    forceRefresh: input.forceRefresh,
  });

  const response = createToolResponse(
    uploads,
    `Fetched ${uploads.videoIds.length} recent upload IDs`,
    [
      createSource("youtube_api", {
        endpoint: "playlistItems.list",
        url: resolved.url,
      }),
    ],
  );
  return textResult(formatToolResult(response));
}

async function videoGetDetails(args: Record<string, unknown>) {
  const input = videoGetDetailsInput.parse(args);
  const videoService = getVideoService();
  const videoId = videoService.resolveVideoId(input.video);
  const video = await videoService.getDetails(videoId, {
    includeTags: input.includeTags,
    forceRefresh: input.forceRefresh,
  });

  const response = createToolResponse(
    video,
    `Video: ${video.title} (${video.statistics.viewCount.toLocaleString()} views)`,
    [
      createSource("youtube_api", {
        endpoint: "videos.list",
        url: `https://www.youtube.com/watch?v=${video.videoId}`,
      }),
    ],
  );
  return textResult(formatToolResult(response));
}

async function videoBatchGetDetails(args: Record<string, unknown>) {
  const input = videoBatchGetDetailsInput.parse(args);
  const videoIds = input.videos ?? (input.video ? [input.video] : []);
  const videos = await getVideoService().batchGetDetails(videoIds, {
    includeTags: input.includeTags,
    forceRefresh: input.forceRefresh,
  });

  const response = createToolResponse(
    { count: videos.length, videos },
    `Fetched details for ${videos.length} videos`,
    [createSource("youtube_api", { endpoint: "videos.list" })],
    videos.length < videoIds.length
      ? [`Only ${videos.length} of ${videoIds.length} videos found`]
      : [],
  );
  return textResult(formatToolResult(response));
}

async function videoSearch(args: Record<string, unknown>) {
  const input = videoSearchInput.parse(args);
  const results = await getVideoService().search({
    query: input.query,
    maxResults: input.maxResults,
    order: input.order,
    type: input.type,
    channelId: input.channelId,
    regionCode: input.regionCode,
    publishedAfter: recencyToPublishedAfter(input.recency),
    videoDuration: input.videoDuration,
    forceRefresh: input.forceRefresh,
  });

  const response = createToolResponse(
    { count: results.length, results },
    `Search returned ${results.length} ${input.type} results for "${input.query}"`,
    [createSource("youtube_api", { endpoint: "search.list" })],
    [],
  );
  return textResult(formatToolResult(response));
}

async function videoPerformanceSnapshot(args: Record<string, unknown>) {
  const input = videoPerformanceSnapshotInput.parse(args);
  const videoService = getVideoService();
  const videoId = videoService.resolveVideoId(input.video);
  const video = await videoService.getDetails(videoId);
  const snapshot = videoService.performanceSnapshot(video);

  const response = createToolResponse(
    snapshot,
    `${video.title}: ${snapshot.viewsPerDay} views/day, ${snapshot.engagementRate}% engagement`,
    [
      createSource("youtube_api", {
        endpoint: "videos.list",
        url: `https://www.youtube.com/watch?v=${videoId}`,
      }),
    ],
  );
  return textResult(formatToolResult(response));
}

async function thumbnailGet(args: Record<string, unknown>) {
  const input = thumbnailGetInput.parse(args);
  const videoService = getVideoService();
  const videoId = videoService.resolveVideoId(input.video);
  const video = await videoService.getDetails(videoId);
  const thumbnails = videoService.getThumbnails(video);

  const response = createToolResponse(
    { videoId, thumbnails },
    `${thumbnails.length} thumbnail variants available`,
    [
      createSource("youtube_api", {
        endpoint: "videos.list",
        url: `https://www.youtube.com/watch?v=${videoId}`,
      }),
    ],
  );
  return textResult(formatToolResult(response));
}

async function strategyChannelAudit(args: Record<string, unknown>) {
  const input = strategyChannelAuditInput.parse(args);
  const channelService = getChannelService();
  const videoService = getVideoService();

  const resolved = await channelService.resolve(input.channel);
  const profile = await channelService.getProfile(
    resolved.channelId,
    input.forceRefresh,
  );
  const uploads = await channelService.getUploads(resolved.channelId, {
    maxResults: input.maxVideos,
    forceRefresh: input.forceRefresh,
  });

  const videos = await videoService.batchGetDetails(uploads.videoIds.slice(0, input.maxVideos));
  const audit = auditChannel(profile, videos);

  const response = createToolResponse(
    audit,
    `Channel audit for ${audit.channelTitle}: ${audit.analyzedVideoCount} videos analyzed, ${audit.performance.outlierCount} outliers`,
    [
      createSource("youtube_api", {
        endpoint: "channels.list, playlistItems.list, videos.list",
        url: resolved.url,
      }),
    ],
    audit.analyzedVideoCount < input.maxVideos
      ? [`Only ${audit.analyzedVideoCount} videos available for analysis`]
      : [],
  );
  return textResult(formatToolResult(response));
}

async function nicheFind(args: Record<string, unknown>) {
  const input = nicheFindInput.parse(args);
  const videoService = getVideoService();
  const warnings: string[] = [];
  const niches = [];

  for (const seedTopic of input.seedTopics) {
    const searchResults = await videoService.search({
      query: seedTopic,
      maxResults: input.maxResults,
      regionCode: input.regionCode,
      order: "viewCount",
    });

    const videoIds = searchResults
      .map((r) => r.videoId)
      .filter((id): id is string => Boolean(id));

    const videos =
      videoIds.length > 0
        ? await videoService.batchGetDetails(videoIds)
        : [];

    niches.push(scoreNicheFromSearch(seedTopic, videos));

    if (videos.length < input.maxResults) {
      warnings.push(`Limited sample size for "${seedTopic}" (${videos.length} videos)`);
    }
  }

  niches.sort((a, b) => b.overallScore - a.overallScore);

  const response = createToolResponse(
    { niches },
    `Ranked ${niches.length} niche opportunities; top: ${niches[0]?.niche ?? "none"}`,
    [createSource("youtube_api", { endpoint: "search.list, videos.list" })],
    warnings,
  );
  return textResult(formatToolResult(response));
}

function publicAdapterEnabled(): boolean {
  return (
    loadEnv().PUBLIC_TRANSCRIPT_ADAPTER_ENABLED ||
    getTranscriptModes().includes("public_adapter")
  );
}

function publicAdapterDisabledError(videoId?: string): AppError {
  return new AppError({
    code: "TRANSCRIPT_UNAVAILABLE",
    message:
      "Fetching captions for a video requires the public transcript adapter. Set PUBLIC_TRANSCRIPT_ADAPTER_ENABLED=true, or pass transcriptText.",
    retryable: false,
    details: { videoId, configuredModes: getTranscriptModes() },
  });
}

/** Resolve transcript text from pasted text or by fetching the video's captions. */
async function loadTranscriptText(input: {
  transcriptText?: string;
  video?: string;
  language?: string;
  forceRefresh?: boolean;
}): Promise<{ text: string; provenance: string; videoId?: string; source: ReturnType<typeof createSource> }> {
  if (input.transcriptText) {
    return {
      text: input.transcriptText,
      provenance: "provided_text",
      source: createSource("user_provided", { provenance: "provided_text" }),
    };
  }
  const videoId = getVideoService().resolveVideoId(input.video!);
  if (!publicAdapterEnabled()) throw publicAdapterDisabledError(videoId);
  const transcript = await getTranscriptService().getTranscript(videoId, {
    language: input.language,
    forceRefresh: input.forceRefresh,
  });
  return {
    text: transcript.text,
    provenance: transcript.isAutoGenerated ? "public_captions_auto" : "public_captions",
    videoId,
    source: createSource("public_captions", {
      url: `https://www.youtube.com/watch?v=${videoId}`,
      provenance: transcript.isAutoGenerated ? "public_captions_auto" : "public_captions",
    }),
  };
}

async function transcriptGet(args: Record<string, unknown>) {
  const input = transcriptGetInput.parse(args);
  const modes = getTranscriptModes();

  if (input.mode === "provided_text" || (input.mode === "auto" && input.transcriptText)) {
    if (!input.transcriptText) {
      throw new AppError({
        code: "TRANSCRIPT_UNAVAILABLE",
        message: "provided_text mode requires transcriptText",
        retryable: false,
        details: { configuredModes: modes },
      });
    }

    const response = createToolResponse(
      {
        text: input.transcriptText,
        language: input.language,
        sourceMode: "provided_text",
        provenance: "user_provided",
      },
      "Transcript loaded from user-provided text",
      [createSource("user_provided", { provenance: "provided_text" })],
    );
    return textResult(formatToolResult(response));
  }

  if ((input.mode === "auto" || input.mode === "public_adapter") && input.video) {
    const videoId = getVideoService().resolveVideoId(input.video);
    if (!publicAdapterEnabled()) throw publicAdapterDisabledError(videoId);
    const transcript = await getTranscriptService().getTranscript(videoId, {
      language: input.language,
      forceRefresh: input.forceRefresh,
    });
    const last = transcript.segments[transcript.segments.length - 1];
    const durationSeconds = last ? Math.round(last.start + last.duration) : 0;
    const wordCount = transcript.text.split(/\s+/).filter(Boolean).length;
    const warnings: string[] = [];
    if (transcript.isAutoGenerated) {
      warnings.push("Auto-generated captions: expect missing punctuation and some misheard words");
    }
    if (!transcript.language.toLowerCase().startsWith(input.language.toLowerCase())) {
      warnings.push(`No ${input.language} captions; returned ${transcript.languageName} instead`);
    }

    const response = createToolResponse(
      {
        videoId,
        language: transcript.language,
        languageName: transcript.languageName,
        isAutoGenerated: transcript.isAutoGenerated,
        durationSeconds,
        wordCount,
        wordsPerMinute: durationSeconds > 0 ? Math.round(wordCount / (durationSeconds / 60)) : null,
        hook: {
          seconds: input.hookSeconds,
          text: extractHook(transcript.segments, input.hookSeconds),
        },
        text: transcript.text,
        ...(input.includeSegments
          ? {
              segments: transcript.segments.map((seg) => ({
                ...seg,
                timestamp: formatTimestamp(seg.start),
              })),
            }
          : {}),
        availableLanguages: transcript.availableLanguages,
        sourceMode: "public_adapter",
        provenance: transcript.isAutoGenerated ? "public_captions_auto" : "public_captions",
      },
      `Transcript for ${videoId}: ${wordCount} words, ${formatTimestamp(durationSeconds)} (${transcript.languageName})`,
      [
        createSource("public_captions", {
          url: `https://www.youtube.com/watch?v=${videoId}`,
          provenance: transcript.language,
        }),
      ],
      warnings,
    );
    return textResult(formatToolResult(response));
  }

  throw new AppError({
    code: "TRANSCRIPT_UNAVAILABLE",
    message:
      input.mode === "owner_oauth" || input.mode === "speech_to_text"
        ? `Transcript mode "${input.mode}" is not implemented yet. Use mode "auto" with a video, or provide transcriptText.`
        : "Provide a video (with the public adapter enabled) or transcriptText.",
    retryable: false,
    details: {
      videoId: input.video,
      configuredModes: modes,
      requestedMode: input.mode,
    },
  });
}

async function transcriptAnalyze(args: Record<string, unknown>) {
  const input = transcriptAnalyzeInput.parse(args);
  const loaded = await loadTranscriptText(input);
  const analysis = analyzeTranscript(loaded.text);

  const response = createToolResponse(
    {
      analysis,
      analysisTypes: input.analysisTypes,
      provenance: loaded.provenance,
      videoId: loaded.videoId,
    },
    `Transcript analysis: ${analysis.wordCount} words, ${analysis.sentenceCount} sentences`,
    [loaded.source, createSource("analysis", { provenance: loaded.provenance })],
  );
  return textResult(formatToolResult(response));
}

function packagingAnalyzeTitle(args: Record<string, unknown>) {
  const input = packagingAnalyzeTitleInput.parse(args);
  const analysis = analyzeTitle(input.title);

  const response = createToolResponse(
    analysis,
    `Title score: ${analysis.score}/100`,
    [createSource("analysis")],
  );
  return textResult(formatToolResult(response));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Subscriber counts for many channels at 1 quota unit per 50. */
async function fetchChannelSubscribers(
  channelIds: string[],
  forceRefresh: boolean,
): Promise<Map<string, number>> {
  const profiles = await getChannelService().getProfiles(channelIds, forceRefresh);
  const out = new Map<string, number>();
  for (const [id, profile] of profiles) {
    const subs = profile.statistics.subscriberCount;
    if (!profile.statistics.hiddenSubscriberCount && typeof subs === "number") {
      out.set(id, subs);
    }
  }
  return out;
}

async function keywordResearch(args: Record<string, unknown>) {
  const input = keywordResearchInput.parse(args);
  const videoService = getVideoService();
  const warnings: string[] = [];
  const suggestOptions = {
    hl: input.language,
    gl: input.regionCode,
    forceRefresh: input.forceRefresh,
  };

  // Autocomplete costs no quota; run it alongside the API calls.
  const autocomplete: Promise<{ demand: DemandSignal; suggestions: string[] } | null> =
    input.includeAutocomplete
      ? (async () => {
          const suggest = getSuggestService();
          const demand = await suggest.measureDemand(input.keyword, suggestOptions);
          const suggestions = await suggest.getSuggestions(input.keyword, suggestOptions);
          return { demand, suggestions };
        })().catch((error) => {
          warnings.push(`Autocomplete unavailable (${errorMessage(error)}); demand uses views only`);
          return null;
        })
      : Promise.resolve(null);

  const searchResults = await videoService.search({
    query: input.keyword,
    maxResults: input.maxResults,
    regionCode: input.regionCode,
    order: "relevance",
    forceRefresh: input.forceRefresh,
  });

  const videoIds = searchResults
    .map((r) => r.videoId)
    .filter((id): id is string => Boolean(id));
  const videos =
    videoIds.length > 0
      ? await videoService.batchGetDetails(videoIds, { forceRefresh: input.forceRefresh })
      : [];

  let channelSubscribers: Map<string, number> | undefined;
  if (videos.length > 0) {
    try {
      channelSubscribers = await fetchChannelSubscribers(
        videos.map((v) => v.channelId),
        input.forceRefresh,
      );
    } catch (error) {
      warnings.push(`Channel sizes unavailable (${errorMessage(error)}); competition uses a views proxy`);
    }
  }

  const ac = await autocomplete;
  const research = researchKeyword(input.keyword, videos, {
    channelSubscribers,
    demand: ac?.demand ?? null,
    suggestions: ac?.suggestions ?? [],
  });
  if (research.confidence === "low") {
    warnings.push("Small sample or missing signals; treat scores as rough");
  }

  const sources = [
    createSource("youtube_api", { endpoint: "search.list, videos.list, channels.list" }),
  ];
  if (ac) sources.push(createSource("youtube_autocomplete", { provenance: "suggestqueries" }));

  const response = createToolResponse(
    research,
    `Keyword "${input.keyword}": ${research.overallScore}/100 (${research.overallBracket}); demand ${research.demand.score}, competition ${research.competition.score}`,
    sources,
    warnings,
  );
  return textResult(formatToolResult(response));
}

async function keywordSuggestions(args: Record<string, unknown>) {
  const input = keywordSuggestionsInput.parse(args);
  const suggest = getSuggestService();
  const options = {
    hl: input.language,
    gl: input.regionCode,
    forceRefresh: input.forceRefresh,
  };
  const warnings: string[] = [];

  const expanded = await suggest.expand(input.seed, {
    ...options,
    alphabet: input.alphabet,
    questions: input.questions,
    modifiers: input.modifiers,
  });
  if (expanded.failedProbes > 0) {
    warnings.push(`${expanded.failedProbes} of ${expanded.probes} autocomplete probes failed`);
  }

  let demand: DemandSignal | null = null;
  if (input.measureDemand) {
    try {
      demand = await suggest.measureDemand(input.seed, options);
    } catch (error) {
      warnings.push(`Demand measurement failed: ${errorMessage(error)}`);
    }
  }

  const top = expanded.suggestions.slice(0, input.maxResults);
  const response = createToolResponse(
    {
      seed: input.seed,
      demand,
      count: top.length,
      totalFound: expanded.suggestions.length,
      suggestions: top,
      questions: top.filter((s) => s.kind === "question").map((s) => s.keyword),
      probes: expanded.probes,
      quotaUnitsUsed: 0,
      note: "Suggestions come from YouTube search autocomplete, ordered by how often and how high they appeared across probes.",
    },
    `${expanded.suggestions.length} autocomplete keywords for "${input.seed}" from ${expanded.probes} probes (0 API quota)`,
    [createSource("youtube_autocomplete", { provenance: "suggestqueries" })],
    warnings,
  );
  return textResult(formatToolResult(response));
}

async function videoVph(args: Record<string, unknown>) {
  const input = videoVphInput.parse(args);
  const videoService = getVideoService();
  const identifiers = input.videos ?? (input.video ? [input.video] : []);
  const videos = await videoService.batchGetDetails(identifiers, {
    forceRefresh: input.forceRefresh,
  });

  const results = videos.map((video) => computeVph(video, input.trendingThreshold));
  const trendingCount = results.filter((r) => r.isTrending).length;

  const response = createToolResponse(
    { count: results.length, results },
    `VPH computed for ${results.length} videos; ${trendingCount} trending (>=${input.trendingThreshold} VPH)`,
    [createSource("youtube_api", { endpoint: "videos.list" })],
  );
  return textResult(formatToolResult(response));
}

async function videoFindOutliers(args: Record<string, unknown>) {
  const input = videoFindOutliersInput.parse(args);
  const channelService = getChannelService();
  const videoService = getVideoService();
  const warnings: string[] = [];
  let videos;
  let baselineViews: number | undefined;
  let context: string;

  if (input.channel) {
    const resolved = await channelService.resolve(input.channel);
    const uploads = await channelService.getUploads(resolved.channelId, {
      maxResults: input.maxResults,
      forceRefresh: input.forceRefresh,
    });
    videos = await videoService.batchGetDetails(
      uploads.videoIds.slice(0, input.maxResults),
      { forceRefresh: input.forceRefresh },
    );
    context = resolved.title ?? resolved.channelId;
  } else {
    const searchResults = await videoService.search({
      query: input.query!,
      maxResults: input.maxResults,
      regionCode: input.regionCode,
      order: "viewCount",
      publishedAfter: recencyToPublishedAfter(input.recency),
      forceRefresh: input.forceRefresh,
    });
    const videoIds = searchResults
      .map((r) => r.videoId)
      .filter((id): id is string => Boolean(id));
    videos =
      videoIds.length > 0
        ? await videoService.batchGetDetails(videoIds, { forceRefresh: input.forceRefresh })
        : [];
    context = input.query!;
    if (videos.length < input.maxResults) {
      warnings.push(`Only ${videos.length} videos found for query "${input.query}"`);
    }
  }

  let channelBaseline: ((video: VideoDetails) => number | undefined) | undefined;
  let baselineType = "sample_median";
  if (input.baseline === "channel") {
    if (input.channel) {
      // The uploads we already fetched are the channel's own baseline.
      channelBaseline = buildChannelBaselines(videos);
      baselineType = "channel_median_by_format";
    } else if (videos.length > 0) {
      try {
        channelBaseline = await buildSearchChannelBaselines(
          videos,
          input.maxChannels,
          input.forceRefresh,
        );
        baselineType = "channel_median_by_format";
        const covered = new Set(videos.filter((v) => channelBaseline!(v) !== undefined).map((v) => v.channelId));
        const uncovered = new Set(videos.map((v) => v.channelId)).size - covered.size;
        if (uncovered > 0) {
          warnings.push(
            `${uncovered} channels beyond maxChannels=${input.maxChannels} were compared to the sample median instead of their own`,
          );
        }
      } catch (error) {
        warnings.push(`Channel baselines unavailable (${errorMessage(error)}); used sample median`);
      }
    }
  }

  const outliers = findOutliers(videos, {
    minOutlierScore: input.minOutlierScore,
    baselineViews,
    channelBaseline,
  });

  const response = createToolResponse(
    {
      context,
      baselineType,
      count: outliers.length,
      outliers,
    },
    `Found ${outliers.length} outliers for ${context} (>=${input.minOutlierScore}x baseline)`,
    [createSource("youtube_api", { endpoint: "search.list, playlistItems.list, videos.list" })],
    warnings,
  );
  return textResult(formatToolResult(response));
}

/**
 * For videos found by search, fetch each channel's recent uploads so every
 * video is compared with its own channel's typical views. Channels are
 * prioritized by how many results they own. Cost: 1 unit for channel
 * profiles + 1 per channel for uploads + 1 per 50 videos.
 */
async function buildSearchChannelBaselines(
  videos: VideoDetails[],
  maxChannels: number,
  forceRefresh: boolean,
): Promise<(video: VideoDetails) => number | undefined> {
  const channelService = getChannelService();
  const counts = new Map<string, number>();
  for (const v of videos) counts.set(v.channelId, (counts.get(v.channelId) ?? 0) + 1);
  const channelIds = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxChannels)
    .map(([id]) => id);

  const profiles = await channelService.getProfiles(channelIds, forceRefresh);
  const uploadIds: string[] = [];
  for (const id of channelIds) {
    const playlistId = profiles.get(id)?.uploadsPlaylistId;
    if (!playlistId) continue;
    try {
      uploadIds.push(...(await channelService.getPlaylistVideoIds(playlistId, 30, forceRefresh)));
    } catch {
      // Skip channels whose uploads cannot be read; they fall back to sample median.
    }
  }
  const uploads =
    uploadIds.length > 0
      ? await getVideoService().batchGetDetails(uploadIds, { forceRefresh })
      : [];
  return buildChannelBaselines(uploads);
}

async function competitorCompare(args: Record<string, unknown>) {
  const input = competitorCompareInput.parse(args);
  const channelService = getChannelService();
  const videoService = getVideoService();
  const profiles = [];

  for (const channelInput of input.channels) {
    const resolved = await channelService.resolve(channelInput);
    const profile = await channelService.getProfile(
      resolved.channelId,
      input.forceRefresh,
    );
    const uploads = await channelService.getUploads(resolved.channelId, {
      maxResults: input.maxVideos,
      forceRefresh: input.forceRefresh,
    });
    const videos = await videoService.batchGetDetails(
      uploads.videoIds.slice(0, input.maxVideos),
      { forceRefresh: input.forceRefresh },
    );
    profiles.push({ profile, videos });
  }

  const comparison = compareChannels(profiles);
  const response = createToolResponse(
    comparison,
    `Compared ${comparison.channels.length} channels; median views leader: ${comparison.winnerByMetric.medianViews ?? "n/a"}`,
    [createSource("youtube_api", { endpoint: "channels.list, playlistItems.list, videos.list" })],
  );
  return textResult(formatToolResult(response));
}

async function competitorSimilarChannels(args: Record<string, unknown>) {
  const input = competitorSimilarChannelsInput.parse(args);
  const channelService = getChannelService();
  const videoService = getVideoService();

  const resolved = await channelService.resolve(input.channel);
  const profile = await channelService.getProfile(
    resolved.channelId,
    input.forceRefresh,
  );
  const uploads = await channelService.getUploads(resolved.channelId, {
    maxResults: 15,
    forceRefresh: input.forceRefresh,
  });
  const sourceVideos = await videoService.batchGetDetails(
    uploads.videoIds.slice(0, 15),
    { forceRefresh: input.forceRefresh },
  );
  const topicTerms = extractTopicTerms(sourceVideos);
  const searchQuery =
    topicTerms.slice(0, 3).join(" ") || profile.title || resolved.channelId;

  const channelSearch = await videoService.search({
    query: searchQuery,
    maxResults: Math.min(input.maxResults * 3, 50),
    type: "channel",
    forceRefresh: input.forceRefresh,
  });

  const candidates = [];
  for (const result of channelSearch) {
    if (!result.channelId) continue;
    const candidateProfile = await channelService.getProfile(
      result.channelId,
      input.forceRefresh,
    );
    candidates.push({
      channelId: candidateProfile.channelId,
      channelTitle: candidateProfile.title,
      subscriberCount: candidateProfile.statistics.subscriberCount,
      videoCount: candidateProfile.statistics.videoCount,
      sampleTitle: result.title,
    });
  }

  const similar = scoreSimilarChannels(profile, topicTerms, candidates).slice(
    0,
    input.maxResults,
  );

  const response = createToolResponse(
    {
      sourceChannel: {
        channelId: profile.channelId,
        channelTitle: profile.title,
        topicTerms,
      },
      count: similar.length,
      similarChannels: similar,
    },
    `Found ${similar.length} similar channels to ${profile.title}`,
    [createSource("youtube_api", { endpoint: "channels.list, search.list, videos.list" })],
    topicTerms.length === 0 ? ["Limited topic terms extracted from source channel"] : [],
  );
  return textResult(formatToolResult(response));
}

async function trendingVideos(args: Record<string, unknown>) {
  const input = trendingVideosInput.parse(args);
  const videoService = getVideoService();

  const searchResults = await videoService.search({
    query: input.query,
    maxResults: input.maxResults,
    regionCode: input.regionCode,
    order: "date",
    publishedAfter: recencyToPublishedAfter(input.recency),
    videoDuration: input.videoDuration,
    forceRefresh: input.forceRefresh,
  });

  const videoIds = searchResults
    .map((r) => r.videoId)
    .filter((id): id is string => Boolean(id));
  const videos =
    videoIds.length > 0
      ? await videoService.batchGetDetails(videoIds, { forceRefresh: input.forceRefresh })
      : [];

  const trending = rankTrendingVideos(videos, { minVph: input.minVph }).slice(
    0,
    input.maxResults,
  );

  const response = createToolResponse(
    {
      query: input.query,
      recency: input.recency,
      minVph: input.minVph,
      count: trending.length,
      videos: trending,
    },
    `Found ${trending.length} trending videos for "${input.query}" (>=${input.minVph} VPH)`,
    [createSource("youtube_api", { endpoint: "search.list, videos.list" })],
    trending.length === 0 ? ["No videos met the minimum VPH threshold"] : [],
  );
  return textResult(formatToolResult(response));
}

async function fetchVideosForChannelOrQuery(options: {
  channel?: string;
  query?: string;
  maxVideos: number;
  forceRefresh?: boolean;
  recency?: string;
  regionCode?: string;
  order?: "viewCount" | "date" | "relevance";
  includeTags?: boolean;
}): Promise<{ videos: VideoDetails[]; context: string }> {
  const channelService = getChannelService();
  const videoService = getVideoService();

  if (options.channel) {
    const resolved = await channelService.resolve(options.channel);
    const uploads = await channelService.getUploads(resolved.channelId, {
      maxResults: options.maxVideos,
      forceRefresh: options.forceRefresh,
    });
    const videos = await videoService.batchGetDetails(
      uploads.videoIds.slice(0, options.maxVideos),
      { includeTags: options.includeTags, forceRefresh: options.forceRefresh },
    );
    return { videos, context: resolved.title ?? resolved.channelId };
  }

  const searchResults = await videoService.search({
    query: options.query!,
    maxResults: options.maxVideos,
    regionCode: options.regionCode,
    order: options.order ?? "viewCount",
    publishedAfter: options.recency ? recencyToPublishedAfter(options.recency) : undefined,
    forceRefresh: options.forceRefresh,
  });
  const videoIds = searchResults
    .map((r) => r.videoId)
    .filter((id): id is string => Boolean(id));
  const videos =
    videoIds.length > 0
      ? await videoService.batchGetDetails(videoIds, {
          includeTags: options.includeTags,
          forceRefresh: options.forceRefresh,
        })
      : [];
  return { videos, context: options.query! };
}

async function collectCommentsFromVideos(
  videoInputs: string[],
  maxPerVideo: number,
  forceRefresh?: boolean,
) {
  const commentService = getCommentService();
  const allComments = [];
  for (const videoInput of videoInputs) {
    const result = await commentService.listComments(videoInput, {
      maxResults: maxPerVideo,
      forceRefresh,
    });
    allComments.push(...result.comments);
  }
  return allComments;
}

async function commentsList(args: Record<string, unknown>) {
  const input = commentsListInput.parse(args);
  const result = await getCommentService().listComments(input.video, {
    maxResults: input.maxResults,
    pageToken: input.pageToken,
    order: input.order,
    forceRefresh: input.forceRefresh,
  });

  const response = createToolResponse(
    result,
    `Fetched ${result.comments.length} comments for video ${result.videoId}`,
    [createSource("youtube_api", { endpoint: "commentThreads.list" })],
  );
  return textResult(formatToolResult(response));
}

async function commentsAnalyze(args: Record<string, unknown>) {
  const input = commentsAnalyzeInput.parse(args);
  const videoInputs = input.videos ?? (input.video ? [input.video] : []);
  const comments = await collectCommentsFromVideos(
    videoInputs,
    input.maxResults,
    input.forceRefresh,
  );
  const analysis = analyzeComments(comments);

  const response = createToolResponse(
    { videoCount: videoInputs.length, analysis },
    `Analyzed ${analysis.totalComments} comments across ${videoInputs.length} video(s)`,
    [createSource("youtube_api", { endpoint: "commentThreads.list" })],
    analysis.totalComments === 0 ? ["No comments available or comments disabled"] : [],
  );
  return textResult(formatToolResult(response));
}

async function commentsFindContentIdeas(args: Record<string, unknown>) {
  const input = commentsFindContentIdeasInput.parse(args);
  const videoInputs = input.videos ?? (input.video ? [input.video] : []);
  const comments = await collectCommentsFromVideos(
    videoInputs,
    input.maxResults,
    input.forceRefresh,
  );
  const ideas = findContentIdeasFromComments(comments);

  const response = createToolResponse(
    { videoCount: videoInputs.length, count: ideas.length, ideas },
    `Found ${ideas.length} content ideas from ${comments.length} comments`,
    [createSource("youtube_api", { endpoint: "commentThreads.list" })],
    ideas.length === 0 ? ["No content ideas extracted; comments may be disabled"] : [],
  );
  return textResult(formatToolResult(response));
}

async function packagingAnalyzeDescription(args: Record<string, unknown>) {
  const input = packagingAnalyzeDescriptionInput.parse(args);
  const videoService = getVideoService();
  let description = input.description ?? "";
  let title = input.title;
  let videoId: string | undefined;

  if (input.video) {
    videoId = videoService.resolveVideoId(input.video);
    const video = await videoService.getDetails(videoId, {
      forceRefresh: input.forceRefresh,
    });
    description = video.description;
    title = video.title;
  }

  const analysis = analyzeDescription(description, title, videoId);
  const response = createToolResponse(
    analysis,
    `Description SEO score: ${analysis.seoScore}/100 (${analysis.wordCount} words, ${analysis.timestampCount} timestamps)`,
    [createSource(input.video ? "youtube_api" : "analysis", { endpoint: "videos.list" })],
    analysis.warnings,
  );
  return textResult(formatToolResult(response));
}

async function packagingRecommendedTags(args: Record<string, unknown>) {
  const input = packagingRecommendedTagsInput.parse(args);
  const videoService = getVideoService();
  const searchResults = await videoService.search({
    query: input.query,
    maxResults: input.maxResults,
    regionCode: input.regionCode,
    order: "viewCount",
    forceRefresh: input.forceRefresh,
  });
  const videoIds = searchResults
    .map((r) => r.videoId)
    .filter((id): id is string => Boolean(id));
  const videos =
    videoIds.length > 0
      ? await videoService.batchGetDetails(videoIds, {
          includeTags: true,
          forceRefresh: input.forceRefresh,
        })
      : [];
  const tags = recommendTagsFromVideos(videos, input.query);

  const response = createToolResponse(
    { query: input.query, count: tags.length, tags },
    `Recommended ${tags.length} tags for "${input.query}"`,
    [createSource("youtube_api", { endpoint: "search.list, videos.list" })],
  );
  return textResult(formatToolResult(response));
}

async function packagingDetectFormulas(args: Record<string, unknown>) {
  const input = packagingDetectFormulasInput.parse(args);
  const { videos, context } = await fetchVideosForChannelOrQuery({
    channel: input.channel,
    query: input.query,
    maxVideos: input.maxVideos,
    forceRefresh: input.forceRefresh,
  });
  const formulas = detectTitleFormulas(videos.map((v) => v.title));

  const response = createToolResponse(
    { context, analyzedCount: videos.length, formulas },
    `Detected ${formulas.length} title formulas for ${context}`,
    [createSource("youtube_api", { endpoint: "search.list, playlistItems.list, videos.list" })],
  );
  return textResult(formatToolResult(response));
}

async function videoTopicCluster(args: Record<string, unknown>) {
  const input = videoTopicClusterInput.parse(args);
  const { videos, context } = await fetchVideosForChannelOrQuery({
    channel: input.channel,
    query: input.query,
    maxVideos: input.maxVideos,
    forceRefresh: input.forceRefresh,
  });
  const clusters = clusterVideosByTopic(videos);

  const response = createToolResponse(
    { context, analyzedCount: videos.length, clusters },
    `Clustered ${videos.length} videos into ${clusters.length} topic groups for ${context}`,
    [createSource("youtube_api", { endpoint: "search.list, playlistItems.list, videos.list" })],
  );
  return textResult(formatToolResult(response));
}

async function videoMostViewed(args: Record<string, unknown>) {
  const input = videoMostViewedInput.parse(args);
  const videoService = getVideoService();
  const searchResults = await videoService.search({
    query: input.query,
    maxResults: input.maxResults,
    regionCode: input.regionCode,
    order: "viewCount",
    publishedAfter: recencyToPublishedAfter(input.recency),
    forceRefresh: input.forceRefresh,
  });
  const videoIds = searchResults
    .map((r) => r.videoId)
    .filter((id): id is string => Boolean(id));
  const videos =
    videoIds.length > 0
      ? await videoService.batchGetDetails(videoIds, { forceRefresh: input.forceRefresh })
      : [];

  const ranked = [...videos]
    .sort((a, b) => b.statistics.viewCount - a.statistics.viewCount)
    .map((v) => ({
      videoId: v.videoId,
      title: v.title,
      channelTitle: v.channelTitle,
      views: v.statistics.viewCount,
      publishedAt: v.publishedAt,
    }));

  const response = createToolResponse(
    { query: input.query, count: ranked.length, videos: ranked },
    `Top ${ranked.length} most-viewed videos for "${input.query}"`,
    [createSource("youtube_api", { endpoint: "search.list, videos.list" })],
  );
  return textResult(formatToolResult(response));
}

async function nicheScore(args: Record<string, unknown>) {
  const input = nicheScoreInput.parse(args);
  const videoService = getVideoService();
  const searchResults = await videoService.search({
    query: input.niche,
    maxResults: input.maxResults,
    regionCode: input.regionCode,
    order: "viewCount",
    forceRefresh: input.forceRefresh,
  });
  const videoIds = searchResults
    .map((r) => r.videoId)
    .filter((id): id is string => Boolean(id));
  const videos =
    videoIds.length > 0 ? await videoService.batchGetDetails(videoIds) : [];
  const score = scoreNiche(input.niche, videos);

  const response = createToolResponse(
    score,
    `Niche "${input.niche}": overall ${score.overallScore}/100, keyword ${score.keywordScore}/100`,
    [createSource("youtube_api", { endpoint: "search.list, videos.list" })],
    score.confidence === "low" ? ["Limited sample size"] : [],
  );
  return textResult(formatToolResult(response));
}

async function nicheMapCompetitors(args: Record<string, unknown>) {
  const input = nicheMapCompetitorsInput.parse(args);
  const videoService = getVideoService();
  const searchResults = await videoService.search({
    query: input.keyword,
    maxResults: input.maxResults,
    regionCode: input.regionCode,
    order: "viewCount",
    forceRefresh: input.forceRefresh,
  });
  const videoIds = searchResults
    .map((r) => r.videoId)
    .filter((id): id is string => Boolean(id));
  const videos =
    videoIds.length > 0 ? await videoService.batchGetDetails(videoIds) : [];
  const competitors = mapCompetitors(input.keyword, videos);

  const response = createToolResponse(
    { keyword: input.keyword, count: competitors.length, competitors },
    `Mapped ${competitors.length} competitor channels for "${input.keyword}"`,
    [createSource("youtube_api", { endpoint: "search.list, videos.list" })],
  );
  return textResult(formatToolResult(response));
}

async function nicheFindGapsHandler(args: Record<string, unknown>) {
  const input = nicheFindGapsInput.parse(args);
  const videoService = getVideoService();
  const topicVideos = new Map<string, VideoDetails[]>();

  for (const topic of input.seedTopics) {
    const searchResults = await videoService.search({
      query: topic,
      maxResults: input.maxResults,
      regionCode: input.regionCode,
      order: "viewCount",
      forceRefresh: input.forceRefresh,
    });
    const videoIds = searchResults
      .map((r) => r.videoId)
      .filter((id): id is string => Boolean(id));
    const videos =
      videoIds.length > 0 ? await videoService.batchGetDetails(videoIds) : [];
    topicVideos.set(topic, videos);
  }

  const gaps = findNicheGaps(input.seedTopics, topicVideos);
  const response = createToolResponse(
    { count: gaps.length, gaps },
    `Found ${gaps.length} niche gaps across ${input.seedTopics.length} topics`,
    [createSource("youtube_api", { endpoint: "search.list, videos.list" })],
  );
  return textResult(formatToolResult(response));
}

async function strategyCompetitorReport(args: Record<string, unknown>) {
  const input = strategyCompetitorReportInput.parse(args);
  const channelService = getChannelService();
  const videoService = getVideoService();
  const profiles = [];

  for (const channelInput of input.channels) {
    const resolved = await channelService.resolve(channelInput);
    const profile = await channelService.getProfile(
      resolved.channelId,
      input.forceRefresh,
    );
    const uploads = await channelService.getUploads(resolved.channelId, {
      maxResults: input.maxVideos,
      forceRefresh: input.forceRefresh,
    });
    const videos = await videoService.batchGetDetails(
      uploads.videoIds.slice(0, input.maxVideos),
      { forceRefresh: input.forceRefresh },
    );
    profiles.push({ profile, videos });
  }

  const comparison = compareChannels(profiles);
  let keywordContext;
  if (input.keyword) {
    const searchResults = await videoService.search({
      query: input.keyword,
      maxResults: 15,
      order: "viewCount",
      forceRefresh: input.forceRefresh,
    });
    const videoIds = searchResults
      .map((r) => r.videoId)
      .filter((id): id is string => Boolean(id));
    const videos =
      videoIds.length > 0 ? await videoService.batchGetDetails(videoIds) : [];
    keywordContext = researchKeyword(input.keyword, videos);
  }

  const report = buildCompetitorReport(comparison, keywordContext);
  const response = createToolResponse(
    report,
    `Competitor report for ${comparison.channels.length} channels with ${report.insights.length} insights`,
    [createSource("youtube_api", { endpoint: "channels.list, playlistItems.list, videos.list, search.list" })],
  );
  return textResult(formatToolResult(response));
}

async function channelGetPlaylists(args: Record<string, unknown>) {
  const input = channelGetPlaylistsInput.parse(args);
  const channelService = getChannelService();
  const resolved = await channelService.resolve(input.channel);
  const playlists = await channelService.getPlaylists(resolved.channelId, {
    maxResults: input.maxResults,
    pageToken: input.pageToken,
    forceRefresh: input.forceRefresh,
  });

  const response = createToolResponse(
    playlists,
    `Fetched ${playlists.playlists.length} playlists for ${resolved.title ?? resolved.channelId}`,
    [createSource("youtube_api", { endpoint: "playlists.list", url: resolved.url })],
  );
  return textResult(formatToolResult(response));
}

async function transcriptSummarize(args: Record<string, unknown>) {
  const input = transcriptSummarizeInput.parse(args);
  const loaded = await loadTranscriptText(input);
  const summary = {
    ...summarizeTranscript(loaded.text),
    provenance: loaded.provenance,
    videoId: loaded.videoId,
  };

  const response = createToolResponse(
    summary,
    `Transcript summary: ${summary.wordCount} words, ~${summary.estimatedDurationMinutes} min`,
    [loaded.source, createSource("analysis", { provenance: loaded.provenance })],
  );
  return textResult(formatToolResult(response));
}

export const TOOL_DEFINITIONS = [
  {
    name: "youtube.healthcheck",
    description: "Server readiness, dependency status, API reachability, and schema version",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "youtube.auth.status",
    description: "Show whether API key and OAuth are configured",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "youtube.quota.status",
    description: "Show estimated YouTube API quota usage by endpoint and day",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "youtube.cache.status",
    description: "Show cache size, freshness, hit rate, and stale records",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "youtube.channel.resolve",
    description: "Resolve channel URL, handle, custom URL, channel ID, or video URL to canonical channel ID",
    inputSchema: {
      type: "object",
      properties: {
        input: { type: "string", description: "Channel URL, @handle, channel ID, or video URL" },
      },
      required: ["input"],
    },
  },
  {
    name: "youtube.channel.get_profile",
    description: "Fetch channel title, description, statistics, thumbnails, and branding metadata",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["channel"],
    },
  },
  {
    name: "youtube.channel.get_uploads",
    description: "Fetch recent uploads through the channel uploads playlist",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 50, default: 25 },
        pageToken: { type: "string" },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["channel"],
    },
  },
  {
    name: "youtube.video.get_details",
    description: "Fetch video metadata, statistics, duration, and thumbnails",
    inputSchema: {
      type: "object",
      properties: {
        video: { type: "string" },
        includeTags: { type: "boolean", default: false },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["video"],
    },
  },
  {
    name: "youtube.video.batch_get_details",
    description: "Batch video lookup by IDs or URLs with cache-aware quota handling",
    inputSchema: {
      type: "object",
      properties: {
        video: { type: "string", description: "Single video ID or URL (alias for videos)" },
        videos: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50 },
        includeTags: { type: "boolean", default: false },
        forceRefresh: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "youtube.video.search",
    description: "Search YouTube by keyword with filters for region, duration, recency, and order",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 50, default: 10 },
        order: { type: "string", enum: ["relevance", "date", "viewCount", "rating"] },
        type: { type: "string", enum: ["video", "channel"] },
        channelId: { type: "string" },
        regionCode: { type: "string" },
        videoDuration: { type: "string", enum: ["any", "short", "medium", "long"] },
        recency: {
          type: "string",
          enum: ["any", "pastHour", "pastDay", "pastWeek", "pastMonth", "pastQuarter", "pastYear"],
        },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["query"],
    },
  },
  {
    name: "youtube.video.performance_snapshot",
    description: "Return views, engagement rate, views per day, and packaging metrics for a video",
    inputSchema: {
      type: "object",
      properties: { video: { type: "string" } },
      required: ["video"],
    },
  },
  {
    name: "youtube.thumbnail.get",
    description: "Return all available thumbnail URLs and dimensions for a video",
    inputSchema: {
      type: "object",
      properties: { video: { type: "string" } },
      required: ["video"],
    },
  },
  {
    name: "youtube.strategy.channel_audit",
    description: "Channel audit with upload cadence, top videos, outliers, title patterns, and thumbnail availability",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        maxVideos: { type: "number", minimum: 5, maximum: 50, default: 25 },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["channel"],
    },
  },
  {
    name: "youtube.niche.find",
    description: "Rank niche opportunities from seed topics using search demand and competition proxies",
    inputSchema: {
      type: "object",
      properties: {
        seedTopics: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 10 },
        regionCode: { type: "string", default: "US" },
        maxResults: { type: "number", minimum: 5, maximum: 25, default: 10 },
      },
      required: ["seedTopics"],
    },
  },
  {
    name: "youtube.transcript.get",
    description:
      "Get a video's transcript (manual or auto captions) with its hook (first N seconds), word count, and speaking pace. Pass a video ID/URL, or transcriptText to use your own. Fetching by video requires PUBLIC_TRANSCRIPT_ADAPTER_ENABLED=true.",
    inputSchema: {
      type: "object",
      properties: {
        video: { type: "string", description: "Video ID or URL" },
        mode: {
          type: "string",
          enum: ["auto", "provided_text", "public_adapter", "owner_oauth", "speech_to_text"],
          default: "auto",
        },
        transcriptText: { type: "string" },
        language: { type: "string", default: "en" },
        includeSegments: {
          type: "boolean",
          default: false,
          description: "Include timestamped caption segments (larger response)",
        },
        hookSeconds: { type: "number", minimum: 5, maximum: 120, default: 30 },
        forceRefresh: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "youtube.transcript.analyze",
    description: "Analyze a transcript (pasted text, or fetched by video) for hook, structure, CTAs, and retention signals",
    inputSchema: {
      type: "object",
      properties: {
        transcriptText: { type: "string", minLength: 10 },
        video: { type: "string", description: "Video ID or URL (alternative to transcriptText)" },
        language: { type: "string", default: "en" },
        analysisTypes: {
          type: "array",
          items: { type: "string", enum: ["hook", "structure", "repurpose", "cta"] },
        },
      },
    },
  },
  {
    name: "youtube.packaging.analyze_title",
    description: "Score a title by clarity, curiosity, specificity, length, and detected formula",
    inputSchema: {
      type: "object",
      properties: { title: { type: "string" } },
      required: ["title"],
    },
  },
  {
    name: "youtube.keyword.research",
    description:
      "Score a keyword on measured demand (YouTube autocomplete rank + top-result views) and competition (subscriber size of ranking channels, share of small channels, result age). Returns a score breakdown, autocomplete suggestions, questions, and top videos. Does not invent search volume.",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string" },
        regionCode: { type: "string", default: "US" },
        language: { type: "string", default: "en" },
        maxResults: { type: "number", minimum: 5, maximum: 50, default: 20 },
        includeAutocomplete: { type: "boolean", default: true },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["keyword"],
    },
  },
  {
    name: "youtube.keyword.suggestions",
    description:
      "Expand a seed into long-tail keywords and viewer questions from YouTube search autocomplete (uses 0 API quota). Optionally probes seed+a..z for a deeper list.",
    inputSchema: {
      type: "object",
      properties: {
        seed: { type: "string" },
        regionCode: { type: "string", default: "US" },
        language: { type: "string", default: "en" },
        alphabet: { type: "boolean", default: false, description: "Also probe 'seed a' .. 'seed z' (26 extra requests)" },
        questions: { type: "boolean", default: true },
        modifiers: { type: "boolean", default: true },
        maxResults: { type: "number", minimum: 1, maximum: 200, default: 50 },
        measureDemand: { type: "boolean", default: true },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["seed"],
    },
  },
  {
    name: "youtube.video.vph",
    description: "Compute views per hour (VPH) and trend bracket for one or more videos",
    inputSchema: {
      type: "object",
      properties: {
        video: { type: "string", description: "Single video ID or URL" },
        videos: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50 },
        trendingThreshold: { type: "number", minimum: 1, default: 100 },
        forceRefresh: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "youtube.video.find_outliers",
    description:
      "Find outlier videos: each video is compared with its own channel's median views for the same format (Shorts vs long-form). Use channel for one channel's breakouts, or query to find breakouts across a niche.",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        query: { type: "string" },
        minOutlierScore: { type: "number", minimum: 1, maximum: 50, default: 2 },
        maxResults: { type: "number", minimum: 5, maximum: 50, default: 25 },
        recency: {
          type: "string",
          enum: ["any", "pastHour", "pastDay", "pastWeek", "pastMonth", "pastQuarter", "pastYear"],
          default: "pastMonth",
        },
        regionCode: { type: "string", default: "US" },
        baseline: {
          type: "string",
          enum: ["channel", "sample"],
          default: "channel",
          description: "channel = vs each channel's own median (accurate, ~2 extra quota units per channel); sample = vs the median of the results",
        },
        maxChannels: { type: "number", minimum: 1, maximum: 25, default: 10 },
        forceRefresh: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "youtube.competitor.compare",
    description: "Compare 2-10 channels by cadence, median views, engagement, and outlier rate",
    inputSchema: {
      type: "object",
      properties: {
        channels: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 10 },
        maxVideos: { type: "number", minimum: 5, maximum: 50, default: 25 },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["channels"],
    },
  },
  {
    name: "youtube.competitor.similar_channels",
    description: "Find channels similar to a source channel by topic overlap and subscriber band",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        maxResults: { type: "number", minimum: 3, maximum: 25, default: 10 },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["channel"],
    },
  },
  {
    name: "youtube.trending.videos",
    description: "Find fast-rising videos in a niche ranked by views per hour with outlier scores",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        regionCode: { type: "string", default: "US" },
        maxResults: { type: "number", minimum: 5, maximum: 50, default: 20 },
        minVph: { type: "number", minimum: 0, default: 25 },
        recency: {
          type: "string",
          enum: ["any", "pastHour", "pastDay", "pastWeek", "pastMonth", "pastQuarter", "pastYear"],
          default: "pastWeek",
        },
        videoDuration: { type: "string", enum: ["any", "short", "medium", "long"], default: "any" },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["query"],
    },
  },
  {
    name: "youtube.comments.list",
    description: "Fetch top-level comments for a video with pagination",
    inputSchema: {
      type: "object",
      properties: {
        video: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 100, default: 20 },
        pageToken: { type: "string" },
        order: { type: "string", enum: ["relevance", "time"], default: "relevance" },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["video"],
    },
  },
  {
    name: "youtube.comments.analyze",
    description: "Analyze comments for sentiment, questions, objections, praise, and audience signals",
    inputSchema: {
      type: "object",
      properties: {
        video: { type: "string" },
        videos: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 5 },
        maxResults: { type: "number", minimum: 5, maximum: 100, default: 30 },
        forceRefresh: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "youtube.comments.find_content_ideas",
    description: "Extract video ideas from audience comments and requests",
    inputSchema: {
      type: "object",
      properties: {
        video: { type: "string" },
        videos: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 5 },
        maxResults: { type: "number", minimum: 5, maximum: 100, default: 50 },
        forceRefresh: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "youtube.packaging.analyze_description",
    description: "Analyze description for SEO, links, timestamps, CTAs, hashtags, and structure",
    inputSchema: {
      type: "object",
      properties: {
        video: { type: "string" },
        description: { type: "string" },
        title: { type: "string" },
        forceRefresh: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "youtube.packaging.recommended_tags",
    description: "Recommend tags from top-performing videos in a niche",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        regionCode: { type: "string", default: "US" },
        maxResults: { type: "number", minimum: 5, maximum: 50, default: 20 },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["query"],
    },
  },
  {
    name: "youtube.packaging.detect_formulas",
    description: "Detect reusable title formulas across a channel or niche search sample",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        query: { type: "string" },
        maxVideos: { type: "number", minimum: 5, maximum: 50, default: 25 },
        forceRefresh: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "youtube.video.topic_cluster",
    description: "Cluster videos by topic themes from titles and descriptions",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        query: { type: "string" },
        maxVideos: { type: "number", minimum: 5, maximum: 50, default: 30 },
        forceRefresh: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "youtube.video.most_viewed",
    description: "Find most-viewed videos for a keyword ranked by view count",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        regionCode: { type: "string", default: "US" },
        maxResults: { type: "number", minimum: 5, maximum: 50, default: 20 },
        recency: {
          type: "string",
          enum: ["any", "pastHour", "pastDay", "pastWeek", "pastMonth", "pastQuarter", "pastYear"],
          default: "any",
        },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["query"],
    },
  },
  {
    name: "youtube.niche.score",
    description: "Deep niche score with demand, competition, monetization, and keyword fit",
    inputSchema: {
      type: "object",
      properties: {
        niche: { type: "string" },
        regionCode: { type: "string", default: "US" },
        maxResults: { type: "number", minimum: 5, maximum: 50, default: 20 },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["niche"],
    },
  },
  {
    name: "youtube.niche.map_competitors",
    description: "Map channels ranking for a target keyword with performance stats",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string" },
        regionCode: { type: "string", default: "US" },
        maxResults: { type: "number", minimum: 5, maximum: 50, default: 20 },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["keyword"],
    },
  },
  {
    name: "youtube.niche.find_gaps",
    description: "Identify niche topics with high demand and weak supply",
    inputSchema: {
      type: "object",
      properties: {
        seedTopics: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 10 },
        regionCode: { type: "string", default: "US" },
        maxResults: { type: "number", minimum: 5, maximum: 25, default: 10 },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["seedTopics"],
    },
  },
  {
    name: "youtube.strategy.competitor_report",
    description: "Full competitor report with comparison, insights, and recommendations",
    inputSchema: {
      type: "object",
      properties: {
        channels: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 10 },
        keyword: { type: "string" },
        maxVideos: { type: "number", minimum: 5, maximum: 50, default: 25 },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["channels"],
    },
  },
  {
    name: "youtube.channel.get_playlists",
    description: "Fetch public playlists and metadata for a channel",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 50, default: 25 },
        pageToken: { type: "string" },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["channel"],
    },
  },
  {
    name: "youtube.transcript.summarize",
    description: "Summarize a transcript (pasted text, or fetched by video) with key claims and questions",
    inputSchema: {
      type: "object",
      properties: {
        transcriptText: { type: "string", minLength: 10 },
        video: { type: "string", description: "Video ID or URL (alternative to transcriptText)" },
        language: { type: "string", default: "en" },
      },
    },
  },
] as const;

const TOOL_NAME_ALIASES = new Map(
  TOOL_DEFINITIONS.map((tool) => [tool.name.replace(/\./g, "_"), tool.name] as const),
);

export function resolveToolName(name: string): string {
  return TOOL_NAME_ALIASES.get(name) ?? name;
}
