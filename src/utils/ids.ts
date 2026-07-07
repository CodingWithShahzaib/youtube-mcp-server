const CHANNEL_ID_RE = /^UC[\w-]{22}$/;
const VIDEO_ID_RE = /^[\w-]{11}$/;

export function isChannelId(value: string): boolean {
  return CHANNEL_ID_RE.test(value);
}

export function isVideoId(value: string): boolean {
  return VIDEO_ID_RE.test(value);
}

export function extractVideoId(input: string): string | null {
  const trimmed = input.trim();

  if (isVideoId(trimmed)) return trimmed;

  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([\w-]{11})/,
    /youtube\.com\/live\/([\w-]{11})/,
  ];

  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (match?.[1]) return match[1];
  }

  return null;
}

export function extractChannelId(input: string): string | null {
  const trimmed = input.trim();
  if (isChannelId(trimmed)) return trimmed;

  const match = trimmed.match(/youtube\.com\/channel\/(UC[\w-]{22})/);
  return match?.[1] ?? null;
}

export function extractHandle(input: string): string | null {
  const trimmed = input.trim();

  if (trimmed.startsWith("@")) {
    return trimmed.slice(1);
  }

  const patterns = [
    /youtube\.com\/@([\w.-]+)/,
    /youtube\.com\/c\/([\w.-]+)/,
    /youtube\.com\/user\/([\w.-]+)/,
  ];

  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (match?.[1]) return match[1];
  }

  return null;
}

export function normalizeIdentifier(input: string): {
  kind: "channel_id" | "handle" | "video_id" | "unknown";
  value: string;
} {
  const trimmed = input.trim();

  const channelId = extractChannelId(trimmed);
  if (channelId) return { kind: "channel_id", value: channelId };

  const videoId = extractVideoId(trimmed);
  if (videoId) return { kind: "video_id", value: videoId };

  const handle = extractHandle(trimmed);
  if (handle) return { kind: "handle", value: handle };

  if (isChannelId(trimmed)) return { kind: "channel_id", value: trimmed };
  if (isVideoId(trimmed)) return { kind: "video_id", value: trimmed };

  if (trimmed.startsWith("@")) {
    return { kind: "handle", value: trimmed.slice(1) };
  }

  return { kind: "unknown", value: trimmed };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
