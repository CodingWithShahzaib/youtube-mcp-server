import { loadEnv } from "../config/env.js";
import { getYouTubeClient } from "./youtubeClient.js";
import { getVideoService } from "./videoService.js";

export interface CommentThread {
  commentId: string;
  authorDisplayName: string;
  text: string;
  likeCount: number;
  publishedAt: string;
  replyCount: number;
}

interface CommentThreadsResponse {
  items?: Array<{
    id?: string;
    snippet?: {
      topLevelComment?: {
        id?: string;
        snippet?: {
          authorDisplayName?: string;
          textDisplay?: string;
          textOriginal?: string;
          likeCount?: number;
          publishedAt?: string;
        };
      };
      totalReplyCount?: number;
    };
  }>;
  nextPageToken?: string;
}

export class CommentService {
  private client = getYouTubeClient();
  private env = loadEnv();
  private videoService = getVideoService();

  async listComments(
    videoInput: string,
    options: {
      maxResults?: number;
      pageToken?: string;
      order?: "relevance" | "time";
      forceRefresh?: boolean;
    } = {},
  ): Promise<{
    videoId: string;
    comments: CommentThread[];
    nextPageToken?: string;
  }> {
    const videoId = this.videoService.resolveVideoId(videoInput);
    const maxResults = Math.min(options.maxResults ?? 20, 100);

    const data = await this.client.request<CommentThreadsResponse>(
      "commentThreads",
      {
        part: "snippet",
        videoId,
        maxResults,
        pageToken: options.pageToken,
        order: options.order ?? "relevance",
        textFormat: "plainText",
      },
      {
        ttlHours: this.env.CACHE_TTL_VIDEO_HOURS,
        forceRefresh: options.forceRefresh,
      },
    );

    const comments: CommentThread[] = (data.items ?? [])
      .map((item) => {
        const top = item.snippet?.topLevelComment;
        const snippet = top?.snippet;
        if (!top?.id || !snippet) return null;
        return {
          commentId: top.id,
          authorDisplayName: snippet.authorDisplayName ?? "Unknown",
          text: snippet.textOriginal ?? snippet.textDisplay ?? "",
          likeCount: snippet.likeCount ?? 0,
          publishedAt: snippet.publishedAt ?? "",
          replyCount: item.snippet?.totalReplyCount ?? 0,
        };
      })
      .filter((c): c is CommentThread => c !== null);

    return { videoId, comments, nextPageToken: data.nextPageToken };
  }
}

let serviceInstance: CommentService | null = null;

export function getCommentService(): CommentService {
  if (!serviceInstance) {
    serviceInstance = new CommentService();
  }
  return serviceInstance;
}
