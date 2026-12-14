import { loadEnv } from "../config/env.js";
import { MAX_BATCH_VIDEO_IDS, SEARCH_PAGE_SIZE } from "../config/defaults.js";
import { getYouTubeClient } from "./youtubeClient.js";
import {
  chunk,
  extractVideoId,
  isVideoId,
  normalizeIdentifier,
} from "../utils/ids.js";
import {
  daysSince,
  engagementRate,
  parseIsoDuration,
  viewsPerDay,
} from "../utils/duration.js";
import { AppError, structuredError } from "../utils/response.js";

export interface VideoDetails {
  videoId: string;
  title: string;
  description: string;
  channelId: string;
  channelTitle: string;
  publishedAt: string;
  durationSeconds: number;
  durationFormatted: string;
  categoryId?: string;
  tags?: string[];
  liveBroadcastContent?: string;
  statistics: {
    viewCount: number;
    likeCount: number;
    commentCount: number;
  };
  thumbnails: Record<string, { url: string; width?: number; height?: number }>;
  defaultLanguage?: string;
  defaultAudioLanguage?: string;
}

export interface VideoSearchResult {
  videoId?: string;
  channelId?: string;
  title: string;
  description: string;
  publishedAt?: string;
  channelTitle?: string;
  thumbnails?: Record<string, { url: string }>;
}

interface YouTubeVideoItem {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    channelId?: string;
    channelTitle?: string;
    publishedAt?: string;
    categoryId?: string;
    tags?: string[];
    liveBroadcastContent?: string;
    defaultLanguage?: string;
    defaultAudioLanguage?: string;
    thumbnails?: Record<string, { url: string; width?: number; height?: number }>;
  };
  contentDetails?: { duration?: string };
  statistics?: {
    viewCount?: string;
    likeCount?: string;
    commentCount?: string;
  };
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export class VideoService {
  private client = getYouTubeClient();
  private env = loadEnv();

  resolveVideoId(input: string): string {
    const id = extractVideoId(input) ?? (isVideoId(input.trim()) ? input.trim() : null);
    if (!id) {
      throw new AppError(
        structuredError("VIDEO_NOT_FOUND", `Invalid video identifier: ${input}`),
      );
    }
    return id;
  }

  async getDetails(
    videoId: string,
    options: { includeTags?: boolean; forceRefresh?: boolean } = {},
  ): Promise<VideoDetails> {
    const results = await this.batchGetDetails([videoId], options);
    const video = results[0];
    if (!video) {
      throw new AppError(structuredError("VIDEO_NOT_FOUND", `Video not found: ${videoId}`));
    }
    return video;
  }

  async batchGetDetails(
    videoIds: string[],
    options: { includeTags?: boolean; forceRefresh?: boolean } = {},
  ): Promise<VideoDetails[]> {
    const uniqueIds = [...new Set(videoIds.map((id) => this.resolveVideoId(id)))];
    const results: VideoDetails[] = [];

    for (const batch of chunk(uniqueIds, MAX_BATCH_VIDEO_IDS)) {
      const parts = options.includeTags
        ? "snippet,contentDetails,statistics"
        : "snippet,contentDetails,statistics";

      const data = await this.client.request<{ items?: YouTubeVideoItem[] }>(
        "videos",
        {
          part: parts,
          id: batch.join(","),
        },
        {
          ttlHours: this.env.CACHE_TTL_VIDEO_HOURS,
          forceRefresh: options.forceRefresh,
        },
      );

      for (const item of data.items ?? []) {
        results.push(this.mapVideo(item, options.includeTags ?? false));
      }
    }

    return results;
  }

  async search(options: {
    query: string;
    maxResults?: number;
    order?: "relevance" | "date" | "viewCount" | "rating";
    type?: "video" | "channel";
    channelId?: string;
    regionCode?: string;
    publishedAfter?: string;
    publishedBefore?: string;
    videoDuration?: "any" | "short" | "medium" | "long";
    forceRefresh?: boolean;
  }): Promise<VideoSearchResult[]> {
    const params: Record<string, string | number | undefined> = {
      part: "snippet",
      q: options.query,
      // Always request a full page: search.list costs 100 units regardless of
      // size, and a fixed size lets every tool share one cached result set.
      maxResults: SEARCH_PAGE_SIZE,
      order: options.order ?? "relevance",
      type: options.type ?? "video",
      channelId: options.channelId,
      regionCode: options.regionCode,
      publishedAfter: options.publishedAfter,
      publishedBefore: options.publishedBefore,
    };

    if (options.videoDuration && options.videoDuration !== "any") {
      params.videoDuration = options.videoDuration;
    }

    const data = await this.client.request<{
      items?: Array<{
        id?: { videoId?: string; channelId?: string };
        snippet?: {
          title?: string;
          description?: string;
          publishedAt?: string;
          channelTitle?: string;
          thumbnails?: Record<string, { url: string }>;
        };
      }>;
    }>("search", params, {
      ttlHours: this.env.CACHE_TTL_SEARCH_HOURS,
      forceRefresh: options.forceRefresh,
    });

    const limit = Math.min(options.maxResults ?? 10, SEARCH_PAGE_SIZE);
    return (data.items ?? []).slice(0, limit).map((item) => ({
      videoId: item.id?.videoId,
      channelId: item.id?.channelId,
      title: item.snippet?.title ?? "",
      description: item.snippet?.description ?? "",
      publishedAt: item.snippet?.publishedAt,
      channelTitle: item.snippet?.channelTitle,
      thumbnails: item.snippet?.thumbnails,
    }));
  }

  getThumbnails(video: VideoDetails): Array<{
    quality: string;
    url: string;
    width?: number;
    height?: number;
  }> {
    return Object.entries(video.thumbnails).map(([quality, thumb]) => ({
      quality,
      url: thumb.url,
      width: thumb.width,
      height: thumb.height,
    }));
  }

  performanceSnapshot(video: VideoDetails) {
    const views = video.statistics.viewCount;
    const ageDays = daysSince(video.publishedAt);

    return {
      videoId: video.videoId,
      title: video.title,
      views,
      likes: video.statistics.likeCount,
      comments: video.statistics.commentCount,
      ageDays: Math.round(ageDays * 10) / 10,
      viewsPerDay: Math.round(viewsPerDay(views, video.publishedAt) * 10) / 10,
      engagementRate:
        Math.round(
          engagementRate(
            video.statistics.likeCount,
            video.statistics.commentCount,
            views,
          ) * 100,
        ) / 100,
      titleLength: video.title.length,
      descriptionLength: video.description.length,
      hasThumbnail: Object.keys(video.thumbnails).length > 0,
      durationSeconds: video.durationSeconds,
    };
  }

  resolveVideoFromChannelInput(input: string): string | null {
    const identifier = normalizeIdentifier(input);
    if (identifier.kind === "video_id") return identifier.value;
    return extractVideoId(input);
  }

  private mapVideo(item: YouTubeVideoItem, includeTags: boolean): VideoDetails {
    const durationSeconds = parseIsoDuration(item.contentDetails?.duration ?? "PT0S");
    return {
      videoId: item.id,
      title: item.snippet?.title ?? "",
      description: item.snippet?.description ?? "",
      channelId: item.snippet?.channelId ?? "",
      channelTitle: item.snippet?.channelTitle ?? "",
      publishedAt: item.snippet?.publishedAt ?? "",
      durationSeconds,
      durationFormatted: formatDuration(durationSeconds),
      categoryId: item.snippet?.categoryId,
      tags: includeTags ? item.snippet?.tags : undefined,
      liveBroadcastContent: item.snippet?.liveBroadcastContent,
      statistics: {
        viewCount: Number(item.statistics?.viewCount ?? 0),
        likeCount: Number(item.statistics?.likeCount ?? 0),
        commentCount: Number(item.statistics?.commentCount ?? 0),
      },
      thumbnails: item.snippet?.thumbnails ?? {},
      defaultLanguage: item.snippet?.defaultLanguage,
      defaultAudioLanguage: item.snippet?.defaultAudioLanguage,
    };
  }
}

let serviceInstance: VideoService | null = null;

export function getVideoService(): VideoService {
  if (!serviceInstance) {
    serviceInstance = new VideoService();
  }
  return serviceInstance;
}
