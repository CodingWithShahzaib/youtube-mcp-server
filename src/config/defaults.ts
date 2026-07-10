export const SCHEMA_VERSION = "0.3.1";

export const QUOTA_COSTS: Record<string, number> = {
  "channels.list": 1,
  "videos.list": 1,
  "search.list": 100,
  "playlistItems.list": 1,
  "playlists.list": 1,
  "commentThreads.list": 1,
  "captions.list": 50,
};

export const DEFAULT_MAX_RESULTS = 25;
export const MAX_BATCH_VIDEO_IDS = 50;
