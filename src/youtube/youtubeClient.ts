import { loadEnv } from "../config/env.js";
import { getCache } from "../storage/cache.js";
import { getQuotaTracker } from "./quotaTracker.js";
import { requestId } from "../utils/response.js";

const BASE_URL = "https://www.googleapis.com/youtube/v3";

export interface YouTubeApiError {
  code: number;
  message: string;
  errors?: Array<{ reason: string; message: string }>;
}

export class YouTubeClient {
  private apiKey: string;

  constructor(apiKey?: string) {
    this.apiKey = apiKey ?? loadEnv().YOUTUBE_API_KEY;
  }

  async request<T>(
    endpoint: string,
    params: Record<string, string | number | boolean | undefined>,
    options: {
      ttlHours?: number;
      forceRefresh?: boolean;
      quotaCost?: number;
    } = {},
  ): Promise<T> {
    const quota = getQuotaTracker();
    quota.assertAvailable(endpoint);

    const cache = getCache();
    const cacheParams = { ...params, endpoint };
    const cached = cache.get<T>(endpoint, cacheParams, options.forceRefresh);

    if (cached.data && !cached.stale) {
      return cached.data;
    }

    const searchParams = new URLSearchParams();
    searchParams.set("key", this.apiKey);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") {
        searchParams.set(key, String(value));
      }
    }

    const url = `${BASE_URL}/${endpoint}?${searchParams.toString()}`;
    const response = await fetch(url);

    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: YouTubeApiError;
      };
      const reason = body.error?.errors?.[0]?.reason ?? "unknown";
      const message = body.error?.message ?? response.statusText;

      if (reason === "quotaExceeded") {
        throw new Error(`QUOTA_EXCEEDED: ${message}`);
      }
      throw new Error(`YouTube API error (${response.status}): ${message}`);
    }

    const data = (await response.json()) as T;
    quota.record(endpoint, requestId(), options.quotaCost);

    if (options.ttlHours !== undefined && options.ttlHours > 0) {
      cache.set(endpoint, cacheParams, data, options.ttlHours);
    }

    return data;
  }

  async healthcheck(): Promise<{ ok: boolean; latencyMs: number }> {
    const start = Date.now();
    await this.request("videoCategories", { part: "snippet", regionCode: "US" }, {
      ttlHours: 24,
    });
    return { ok: true, latencyMs: Date.now() - start };
  }
}

let clientInstance: YouTubeClient | null = null;

export function getYouTubeClient(): YouTubeClient {
  if (!clientInstance) {
    clientInstance = new YouTubeClient();
  }
  return clientInstance;
}
