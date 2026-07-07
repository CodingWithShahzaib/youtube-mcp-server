import { z } from "zod";

export const channelResolveInput = z.object({
  input: z.string().min(1).describe("Channel URL, handle (@name), channel ID, or video URL"),
});

export const channelGetProfileInput = z.object({
  channel: z.string().min(1).describe("Channel URL, handle, or channel ID"),
  forceRefresh: z.boolean().optional().default(false),
});

export const channelGetUploadsInput = z.object({
  channel: z.string().min(1),
  maxResults: z.number().int().min(1).max(50).optional().default(25),
  pageToken: z.string().optional(),
  forceRefresh: z.boolean().optional().default(false),
});

export const videoGetDetailsInput = z.object({
  video: z.string().min(1).describe("Video ID or URL"),
  includeTags: z.boolean().optional().default(false),
  forceRefresh: z.boolean().optional().default(false),
});

export const videoBatchGetDetailsInput = z.object({
  videos: z.array(z.string()).min(1).max(50),
  includeTags: z.boolean().optional().default(false),
  forceRefresh: z.boolean().optional().default(false),
});

export const videoSearchInput = z.object({
  query: z.string().min(1),
  maxResults: z.number().int().min(1).max(50).optional().default(10),
  order: z.enum(["relevance", "date", "viewCount", "rating"]).optional().default("relevance"),
  type: z.enum(["video", "channel"]).optional().default("video"),
  channelId: z.string().optional(),
  regionCode: z.string().length(2).optional(),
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
  maxVideos: z.number().int().min(5).max(50).optional().default(25),
  forceRefresh: z.boolean().optional().default(false),
});

export const nicheFindInput = z.object({
  seedTopics: z.array(z.string()).min(1).max(10),
  regionCode: z.string().length(2).optional().default("US"),
  maxResults: z.number().int().min(5).max(25).optional().default(10),
});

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
