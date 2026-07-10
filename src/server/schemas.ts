import { z } from "zod";
import {
  coerceInt,
  regionCodeSchema,
  withStringArrayAlias,
  withVideoListAlias,
} from "./schemaUtils.js";

export const channelResolveInput = z.object({
  input: z.string().min(1).describe("Channel URL, handle (@name), channel ID, or video URL"),
});

export const channelGetProfileInput = z.object({
  channel: z.string().min(1).describe("Channel URL, handle, or channel ID"),
  forceRefresh: z.boolean().optional().default(false),
});

export const channelGetUploadsInput = z.object({
  channel: z.string().min(1),
  maxResults: coerceInt(1, 50, 25),
  pageToken: z.string().optional(),
  forceRefresh: z.boolean().optional().default(false),
});

export const videoGetDetailsInput = z.object({
  video: z.string().min(1).describe("Video ID or URL"),
  includeTags: z.boolean().optional().default(false),
  forceRefresh: z.boolean().optional().default(false),
});

export const videoBatchGetDetailsInput = withVideoListAlias(
  z
    .object({
      video: z.string().min(1).optional(),
      videos: z.array(z.string()).min(1).max(50).optional(),
      includeTags: z.boolean().optional().default(false),
      forceRefresh: z.boolean().optional().default(false),
    })
    .refine((data) => Boolean(data.video) || Boolean(data.videos?.length), {
      message: "Provide either video or videos",
    }),
);

export const videoSearchInput = z.object({
  query: z.string().min(1),
  maxResults: coerceInt(1, 50, 10),
  order: z.enum(["relevance", "date", "viewCount", "rating"]).optional().default("relevance"),
  type: z.enum(["video", "channel"]).optional().default("video"),
  channelId: z.string().optional(),
  regionCode: regionCodeSchema(),
  videoDuration: z.enum(["any", "short", "medium", "long"]).optional().default("any"),
  recency: z
    .enum([
      "any",
      "pastHour",
      "pastDay",
      "pastWeek",
      "pastMonth",
      "pastQuarter",
      "pastYear",
    ])
    .optional()
    .default("any"),
  forceRefresh: z.boolean().optional().default(false),
});

export const thumbnailGetInput = z.object({
  video: z.string().min(1),
});

export const strategyChannelAuditInput = z.object({
  channel: z.string().min(1),
  maxVideos: coerceInt(3, 50, 25),
  forceRefresh: z.boolean().optional().default(false),
});

export const nicheFindInput = withStringArrayAlias(
  z.object({
    seedTopics: z.array(z.string()).min(1).max(10),
    regionCode: regionCodeSchema(),
    maxResults: coerceInt(1, 25, 10),
    forceRefresh: z.boolean().optional().default(false),
  }),
  "seedTopics",
);

export const transcriptGetInput = z.object({
  video: z.string().optional(),
  mode: z.enum(["provided_text", "owner_oauth", "public_adapter", "speech_to_text"]),
  transcriptText: z.string().optional(),
  language: z.string().optional().default("en"),
});

export const transcriptAnalyzeInput = z.object({
  transcriptText: z.string().min(10),
  analysisTypes: z
    .array(z.enum(["hook", "structure", "repurpose", "cta"]))
    .optional()
    .default(["hook", "structure"]),
});

export const packagingAnalyzeTitleInput = z.object({
  title: z.string().min(1),
});

export const videoPerformanceSnapshotInput = z.object({
  video: z.string().min(1),
});

export const keywordResearchInput = z.object({
  keyword: z.string().min(1),
  regionCode: regionCodeSchema(),
  maxResults: coerceInt(1, 50, 20),
  forceRefresh: z.boolean().optional().default(false),
});

export const videoVphInput = withVideoListAlias(
  z
    .object({
      video: z.string().min(1).optional(),
      videos: z.array(z.string()).min(1).max(50).optional(),
      trendingThreshold: coerceInt(1, undefined, 100),
      forceRefresh: z.boolean().optional().default(false),
    })
    .refine((data) => Boolean(data.video) || Boolean(data.videos?.length), {
      message: "Provide either video or videos",
    }),
);

export const videoFindOutliersInput = z
  .object({
    channel: z.string().min(1).optional(),
    query: z.string().min(1).optional(),
    minOutlierScore: z.coerce.number().min(1).max(50).optional().default(2),
    maxResults: coerceInt(1, 50, 25),
    recency: z
      .enum([
        "any",
        "pastHour",
        "pastDay",
        "pastWeek",
        "pastMonth",
        "pastQuarter",
        "pastYear",
      ])
      .optional()
      .default("pastMonth"),
    regionCode: regionCodeSchema(),
    forceRefresh: z.boolean().optional().default(false),
  })
  .refine((data) => Boolean(data.channel) || Boolean(data.query), {
    message: "Provide either channel or query",
  });

export const competitorCompareInput = withStringArrayAlias(
  z.object({
    channels: z.array(z.string()).min(2).max(10),
    maxVideos: coerceInt(3, 50, 25),
    forceRefresh: z.boolean().optional().default(false),
  }),
  "channels",
);

export const competitorSimilarChannelsInput = z.object({
  channel: z.string().min(1),
  maxResults: coerceInt(1, 25, 10),
  forceRefresh: z.boolean().optional().default(false),
});

export const trendingVideosInput = z.object({
  query: z.string().min(1),
  regionCode: regionCodeSchema(),
  maxResults: coerceInt(1, 50, 20),
  minVph: z.coerce.number().min(0).optional().default(25),
  recency: z
    .enum([
      "any",
      "pastHour",
      "pastDay",
      "pastWeek",
      "pastMonth",
      "pastQuarter",
      "pastYear",
    ])
    .optional()
    .default("pastWeek"),
  videoDuration: z.enum(["any", "short", "medium", "long"]).optional().default("any"),
  forceRefresh: z.boolean().optional().default(false),
});

export const commentsListInput = z.object({
  video: z.string().min(1),
  maxResults: coerceInt(1, 100, 20),
  pageToken: z.string().optional(),
  order: z.enum(["relevance", "time"]).optional().default("relevance"),
  forceRefresh: z.boolean().optional().default(false),
});

export const commentsAnalyzeInput = withVideoListAlias(
  z
    .object({
      video: z.string().min(1).optional(),
      videos: z.array(z.string()).min(1).max(5).optional(),
      maxResults: coerceInt(1, 100, 30),
      forceRefresh: z.boolean().optional().default(false),
    })
    .refine((data) => Boolean(data.video) || Boolean(data.videos?.length), {
      message: "Provide either video or videos",
    }),
);

export const commentsFindContentIdeasInput = withVideoListAlias(
  z
    .object({
      video: z.string().min(1).optional(),
      videos: z.array(z.string()).min(1).max(5).optional(),
      maxResults: coerceInt(1, 100, 50),
      forceRefresh: z.boolean().optional().default(false),
    })
    .refine((data) => Boolean(data.video) || Boolean(data.videos?.length), {
      message: "Provide either video or videos",
    }),
);

export const packagingAnalyzeDescriptionInput = z
  .object({
    video: z.string().min(1).optional(),
    description: z.string().optional(),
    title: z.string().optional(),
    forceRefresh: z.boolean().optional().default(false),
  })
  .refine((data) => Boolean(data.video) || Boolean(data.description), {
    message: "Provide either video or description",
  });

export const packagingRecommendedTagsInput = z.object({
  query: z.string().min(1),
  regionCode: regionCodeSchema(),
  maxResults: coerceInt(1, 50, 20),
  forceRefresh: z.boolean().optional().default(false),
});

export const packagingDetectFormulasInput = z
  .object({
    channel: z.string().min(1).optional(),
    query: z.string().min(1).optional(),
    maxVideos: coerceInt(3, 50, 25),
    forceRefresh: z.boolean().optional().default(false),
  })
  .refine((data) => Boolean(data.channel) || Boolean(data.query), {
    message: "Provide either channel or query",
  });

export const videoTopicClusterInput = z
  .object({
    channel: z.string().min(1).optional(),
    query: z.string().min(1).optional(),
    maxVideos: coerceInt(3, 50, 30),
    forceRefresh: z.boolean().optional().default(false),
  })
  .refine((data) => Boolean(data.channel) || Boolean(data.query), {
    message: "Provide either channel or query",
  });

export const videoMostViewedInput = z.object({
  query: z.string().min(1),
  regionCode: regionCodeSchema(),
  maxResults: coerceInt(1, 50, 20),
  recency: z
    .enum([
      "any",
      "pastHour",
      "pastDay",
      "pastWeek",
      "pastMonth",
      "pastQuarter",
      "pastYear",
    ])
    .optional()
    .default("any"),
  forceRefresh: z.boolean().optional().default(false),
});

export const nicheScoreInput = z.object({
  niche: z.string().min(1),
  regionCode: regionCodeSchema(),
  maxResults: coerceInt(1, 50, 20),
  forceRefresh: z.boolean().optional().default(false),
});

export const nicheMapCompetitorsInput = z.object({
  keyword: z.string().min(1),
  regionCode: regionCodeSchema(),
  maxResults: coerceInt(1, 50, 20),
  forceRefresh: z.boolean().optional().default(false),
});

export const nicheFindGapsInput = withStringArrayAlias(
  z.object({
    seedTopics: z.array(z.string()).min(1).max(10),
    regionCode: regionCodeSchema(),
    maxResults: coerceInt(1, 25, 10),
    forceRefresh: z.boolean().optional().default(false),
  }),
  "seedTopics",
);

export const strategyCompetitorReportInput = withStringArrayAlias(
  z.object({
    channels: z.array(z.string()).min(2).max(10),
    keyword: z.string().optional(),
    maxVideos: coerceInt(3, 50, 25),
    forceRefresh: z.boolean().optional().default(false),
  }),
  "channels",
);

export const channelGetPlaylistsInput = z.object({
  channel: z.string().min(1),
  maxResults: coerceInt(1, 50, 25),
  pageToken: z.string().optional(),
  forceRefresh: z.boolean().optional().default(false),
});

export const transcriptSummarizeInput = z.object({
  transcriptText: z.string().min(20),
});

export function recencyToPublishedAfter(recency: string): string | undefined {
  if (recency === "any") return undefined;
  const now = new Date();
  const offsets: Record<string, number> = {
    pastHour: 1,
    pastDay: 24,
    pastWeek: 24 * 7,
    pastMonth: 24 * 30,
    pastQuarter: 24 * 90,
    pastYear: 24 * 365,
  };
  const hours = offsets[recency];
  if (!hours) return undefined;
  return new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();
}
