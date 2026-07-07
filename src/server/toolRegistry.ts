import { getTranscriptModes, loadEnv } from "../config/env.js";
import { SCHEMA_VERSION } from "../config/defaults.js";
import { auditChannel, analyzeTitle, analyzeTranscript, scoreNicheFromSearch } from "../analysis/channelAnalyzer.js";
import { getCache } from "../storage/cache.js";
import { getQuotaTracker } from "../youtube/quotaTracker.js";
import { getChannelService } from "../youtube/channelService.js";
import { getVideoService } from "../youtube/videoService.js";
import { getYouTubeClient } from "../youtube/youtubeClient.js";
import {
  AppError,
  createSource,
  createToolResponse,
  formatToolResult,
} from "../utils/response.js";
import {
  channelGetProfileInput,
  channelGetUploadsInput,
  channelResolveInput,
  nicheFindInput,
  packagingAnalyzeTitleInput,
  recencyToPublishedAfter,
  strategyChannelAuditInput,
  thumbnailGetInput,
  transcriptAnalyzeInput,
  transcriptGetInput,
  videoBatchGetDetailsInput,
  videoGetDetailsInput,
  videoPerformanceSnapshotInput,
  videoSearchInput,
} from "./schemas.js";

function textResult(text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    ...(isError ? { isError: true as const } : {}),
  };
}

function handleError(error: unknown) {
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
    switch (name) {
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
        return transcriptGet(args);
      case "youtube.transcript.analyze":
        return transcriptAnalyze(args);
      case "youtube.packaging.analyze_title":
        return packagingAnalyzeTitle(args);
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
  const videos = await getVideoService().batchGetDetails(input.videos, {
    includeTags: input.includeTags,
    forceRefresh: input.forceRefresh,
  });

  const response = createToolResponse(
    { count: videos.length, videos },
    `Fetched details for ${videos.length} videos`,
    [createSource("youtube_api", { endpoint: "videos.list" })],
    videos.length < input.videos.length
      ? [`Only ${videos.length} of ${input.videos.length} videos found`]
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

function transcriptGet(args: Record<string, unknown>) {
  const input = transcriptGetInput.parse(args);
  const modes = getTranscriptModes();

  if (input.mode === "provided_text") {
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

  throw new AppError({
    code: "TRANSCRIPT_UNAVAILABLE",
    message:
      "Transcript is not available through the configured transcript modes. Use provided_text mode or configure OAuth for owner captions.",
    retryable: false,
    details: {
      videoId: input.video,
      configuredModes: modes,
      requestedMode: input.mode,
    },
  });
}

function transcriptAnalyze(args: Record<string, unknown>) {
  const input = transcriptAnalyzeInput.parse(args);
  const analysis = analyzeTranscript(input.transcriptText);

  const response = createToolResponse(
    {
      analysis,
      analysisTypes: input.analysisTypes,
      provenance: "provided_text",
    },
    `Transcript analysis: ${analysis.wordCount} words, ${analysis.sentenceCount} sentences`,
    [createSource("analysis", { provenance: "provided_text" })],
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
        videos: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50 },
        includeTags: { type: "boolean", default: false },
        forceRefresh: { type: "boolean", default: false },
      },
      required: ["videos"],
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
    description: "Retrieve transcript using approved modes (provided_text supported; OAuth captions planned)",
    inputSchema: {
      type: "object",
      properties: {
        video: { type: "string" },
        mode: {
          type: "string",
          enum: ["provided_text", "owner_oauth", "public_adapter", "speech_to_text"],
        },
        transcriptText: { type: "string" },
        language: { type: "string", default: "en" },
      },
      required: ["mode"],
    },
  },
  {
    name: "youtube.transcript.analyze",
    description: "Analyze user-provided transcript for hook, structure, CTAs, and retention signals",
    inputSchema: {
      type: "object",
      properties: {
        transcriptText: { type: "string", minLength: 10 },
        analysisTypes: {
          type: "array",
          items: { type: "string", enum: ["hook", "structure", "repurpose", "cta"] },
        },
      },
      required: ["transcriptText"],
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
] as const;
