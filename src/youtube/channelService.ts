import { loadEnv } from "../config/env.js";
import { getYouTubeClient } from "./youtubeClient.js";
import { normalizeIdentifier } from "../utils/ids.js";
import { AppError, structuredError } from "../utils/response.js";

export interface ResolvedChannel {
  channelId: string;
  title?: string;
  handle?: string;
  customUrl?: string;
  url: string;
  urlVariants: string[];
}

export interface ChannelProfile {
  channelId: string;
  title: string;
  description: string;
  country?: string;
  publishedAt?: string;
  customUrl?: string;
  handle?: string;
  thumbnails: Record<string, { url: string; width?: number; height?: number }>;
  statistics: {
    viewCount?: number;
    subscriberCount?: number;
    hiddenSubscriberCount?: boolean;
    videoCount?: number;
  };
  branding?: {
    keywords?: string;
    unsubscribedTrailer?: string;
  };
  uploadsPlaylistId?: string;
}

interface YouTubeChannelItem {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    customUrl?: string;
    publishedAt?: string;
    country?: string;
    thumbnails?: Record<string, { url: string; width?: number; height?: number }>;
  };
  statistics?: {
    viewCount?: string;
    subscriberCount?: string;
    hiddenSubscriberCount?: boolean;
    videoCount?: string;
  };
  contentDetails?: {
    relatedPlaylists?: { uploads?: string };
  };
  brandingSettings?: {
    channel?: {
      keywords?: string;
      unsubscribedTrailer?: string;
    };
  };
}

interface ChannelsListResponse {
  items?: YouTubeChannelItem[];
}

export class ChannelService {
  private client = getYouTubeClient();
  private env = loadEnv();

  async resolve(input: string): Promise<ResolvedChannel> {
    const identifier = normalizeIdentifier(input);

    if (identifier.kind === "channel_id") {
      const profile = await this.getProfile(identifier.value);
      return this.toResolved(profile);
    }

    if (identifier.kind === "handle") {
      const data = await this.client.request<ChannelsListResponse>(
        "channels",
        {
          part: "snippet",
          forHandle: identifier.value,
        },
        { ttlHours: this.env.CACHE_TTL_CHANNEL_HOURS },
      );

      const item = data.items?.[0];
      if (!item) {
        throw new AppError(
          structuredError("CHANNEL_NOT_FOUND", `Channel not found for @${identifier.value}`),
        );
      }

      return this.toResolved(this.mapChannel(item));
    }

    if (identifier.kind === "video_id") {
      const videoData = await this.client.request<{
        items?: Array<{ snippet?: { channelId?: string; channelTitle?: string } }>;
      }>(
        "videos",
        { part: "snippet", id: identifier.value },
        { ttlHours: this.env.CACHE_TTL_VIDEO_HOURS },
      );

      const channelId = videoData.items?.[0]?.snippet?.channelId;
      if (!channelId) {
        throw new AppError(
          structuredError("CHANNEL_NOT_FOUND", "Could not resolve channel from video URL"),
        );
      }

      const profile = await this.getProfile(channelId);
      return this.toResolved(profile);
    }

    const searchData = await this.client.request<{
      items?: Array<{ id?: { channelId?: string }; snippet?: { channelTitle?: string } }>;
    }>(
      "search",
      {
        part: "snippet",
        q: identifier.value,
        type: "channel",
        maxResults: 1,
      },
      { ttlHours: this.env.CACHE_TTL_SEARCH_HOURS },
    );

    const channelId = searchData.items?.[0]?.id?.channelId;
    if (!channelId) {
      throw new AppError(
        structuredError("INVALID_CHANNEL_IDENTIFIER", `Could not resolve channel: ${input}`),
      );
    }

    const profile = await this.getProfile(channelId);
    return this.toResolved(profile);
  }

  async getProfile(
    channelId: string,
    forceRefresh = false,
  ): Promise<ChannelProfile> {
    const data = await this.client.request<ChannelsListResponse>(
      "channels",
      {
        part: "snippet,statistics,contentDetails,brandingSettings",
        id: channelId,
      },
      {
        ttlHours: this.env.CACHE_TTL_CHANNEL_HOURS,
        forceRefresh,
      },
    );

    const item = data.items?.[0];
    if (!item) {
      throw new AppError(
        structuredError("CHANNEL_NOT_FOUND", `Channel not found: ${channelId}`),
      );
    }

    return this.mapChannel(item);
  }

  async getUploads(
    channelId: string,
    options: {
      maxResults?: number;
      pageToken?: string;
      forceRefresh?: boolean;
    } = {},
  ): Promise<{
    channelId: string;
    uploadsPlaylistId: string;
    videoIds: string[];
    nextPageToken?: string;
    totalResults?: number;
  }> {
    const profile = await this.getProfile(channelId, options.forceRefresh);
    const uploadsPlaylistId = profile.uploadsPlaylistId;

    if (!uploadsPlaylistId) {
      throw new AppError(
        structuredError("CHANNEL_NOT_FOUND", "Uploads playlist not available for channel"),
      );
    }

    const data = await this.client.request<{
      items?: Array<{ contentDetails?: { videoId?: string } }>;
      nextPageToken?: string;
      pageInfo?: { totalResults?: number };
    }>(
      "playlistItems",
      {
        part: "contentDetails",
        playlistId: uploadsPlaylistId,
        maxResults: Math.min(options.maxResults ?? 25, 50),
        pageToken: options.pageToken,
      },
      {
        ttlHours: this.env.CACHE_TTL_VIDEO_HOURS,
        forceRefresh: options.forceRefresh,
      },
    );

    const videoIds =
      data.items
        ?.map((item) => item.contentDetails?.videoId)
        .filter((id): id is string => Boolean(id)) ?? [];

    return {
      channelId,
      uploadsPlaylistId,
      videoIds,
      nextPageToken: data.nextPageToken,
      totalResults: data.pageInfo?.totalResults,
    };
  }

  /**
   * Fetch many channel profiles at 1 quota unit per 50 channels (vs 1 per
   * channel with getProfile). Missing channels are simply absent from the map.
   */
  async getProfiles(
    channelIds: string[],
    forceRefresh = false,
  ): Promise<Map<string, ChannelProfile>> {
    const unique = [...new Set(channelIds.filter(Boolean))].sort();
    const out = new Map<string, ChannelProfile>();
    for (let i = 0; i < unique.length; i += 50) {
      const batch = unique.slice(i, i + 50);
      const data = await this.client.request<ChannelsListResponse>(
        "channels",
        { part: "snippet,statistics,contentDetails", id: batch.join(",") },
        { ttlHours: this.env.CACHE_TTL_CHANNEL_HOURS, forceRefresh },
      );
      for (const item of data.items ?? []) {
        const profile = this.mapChannel(item);
        out.set(profile.channelId, profile);
      }
    }
    return out;
  }

  /** Latest video IDs from a playlist (1 quota unit). */
  async getPlaylistVideoIds(
    playlistId: string,
    maxResults = 30,
    forceRefresh = false,
  ): Promise<string[]> {
    const data = await this.client.request<{
      items?: Array<{ contentDetails?: { videoId?: string } }>;
    }>(
      "playlistItems",
      { part: "contentDetails", playlistId, maxResults: Math.min(maxResults, 50) },
      { ttlHours: this.env.CACHE_TTL_VIDEO_HOURS, forceRefresh },
    );
    return (
      data.items
        ?.map((item) => item.contentDetails?.videoId)
        .filter((id): id is string => Boolean(id)) ?? []
    );
  }

  async getPlaylists(
    channelId: string,
    options: {
      maxResults?: number;
      pageToken?: string;
      forceRefresh?: boolean;
    } = {},
  ): Promise<{
    channelId: string;
    playlists: Array<{
      playlistId: string;
      title: string;
      description: string;
      itemCount?: number;
      publishedAt?: string;
    }>;
    nextPageToken?: string;
  }> {
    const data = await this.client.request<{
      items?: Array<{
        id?: string;
        snippet?: {
          title?: string;
          description?: string;
          publishedAt?: string;
        };
        contentDetails?: { itemCount?: number };
      }>;
      nextPageToken?: string;
    }>(
      "playlists",
      {
        part: "snippet,contentDetails",
        channelId,
        maxResults: Math.min(options.maxResults ?? 25, 50),
        pageToken: options.pageToken,
      },
      {
        ttlHours: this.env.CACHE_TTL_CHANNEL_HOURS,
        forceRefresh: options.forceRefresh,
      },
    );

    const playlists =
      data.items?.map((item) => ({
        playlistId: item.id ?? "",
        title: item.snippet?.title ?? "",
        description: item.snippet?.description ?? "",
        itemCount: item.contentDetails?.itemCount,
        publishedAt: item.snippet?.publishedAt,
      })) ?? [];

    return { channelId, playlists, nextPageToken: data.nextPageToken };
  }

  private mapChannel(item: YouTubeChannelItem): ChannelProfile {
    const customUrl = item.snippet?.customUrl;
    return {
      channelId: item.id,
      title: item.snippet?.title ?? "",
      description: item.snippet?.description ?? "",
      country: item.snippet?.country,
      publishedAt: item.snippet?.publishedAt,
      customUrl,
      handle: customUrl?.startsWith("@") ? customUrl.slice(1) : customUrl,
      thumbnails: item.snippet?.thumbnails ?? {},
      statistics: {
        viewCount: item.statistics?.viewCount
          ? Number(item.statistics.viewCount)
          : undefined,
        subscriberCount: item.statistics?.subscriberCount
          ? Number(item.statistics.subscriberCount)
          : undefined,
        hiddenSubscriberCount: item.statistics?.hiddenSubscriberCount,
        videoCount: item.statistics?.videoCount
          ? Number(item.statistics.videoCount)
          : undefined,
      },
      branding: {
        keywords: item.brandingSettings?.channel?.keywords,
        unsubscribedTrailer: item.brandingSettings?.channel?.unsubscribedTrailer,
      },
      uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads,
    };
  }

  private toResolved(profile: ChannelProfile): ResolvedChannel {
    const handle = profile.handle ?? profile.customUrl?.replace(/^@/, "");
    const urlVariants = [
      `https://www.youtube.com/channel/${profile.channelId}`,
      ...(handle ? [`https://www.youtube.com/@${handle}`] : []),
    ];

    return {
      channelId: profile.channelId,
      title: profile.title,
      handle,
      customUrl: profile.customUrl,
      url: urlVariants[urlVariants.length - 1] ?? urlVariants[0]!,
      urlVariants,
    };
  }
}

let serviceInstance: ChannelService | null = null;

export function getChannelService(): ChannelService {
  if (!serviceInstance) {
    serviceInstance = new ChannelService();
  }
  return serviceInstance;
}
