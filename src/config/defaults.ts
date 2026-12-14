export const SCHEMA_VERSION = "0.4.0";

export const QUOTA_COSTS: Record<string, number> = {
  "channels.list": 1,
  "videos.list": 1,
  "search.list": 100,
  "playlistItems.list": 1,
  "playlists.list": 1,
  "commentThreads.list": 1,
  "captions.list": 50,
  "videoCategories.list": 1,
};

/**
 * Quota cost for an endpoint. The client passes bare resource names
 * ("search"), while costs are documented as "<resource>.list"; accept both so
 * search is never under-counted as 1 unit.
 */
export function quotaCostFor(endpoint: string): number {
  const key = endpoint.endsWith(".list") ? endpoint : `${endpoint}.list`;
  return QUOTA_COSTS[key] ?? 1;
}

/** search.list costs the same for 1 or 50 results, so always fetch the max. */
export const SEARCH_PAGE_SIZE = 50;

export const DEFAULT_MAX_RESULTS = 25;
export const MAX_BATCH_VIDEO_IDS = 50;
