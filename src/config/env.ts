import { z } from "zod";

export const envSchema = z.object({
  YOUTUBE_API_KEY: z.string().min(1, "YOUTUBE_API_KEY is required"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),
  CACHE_DB_PATH: z.string().default("./data/cache.db"),
  MAX_DAILY_QUOTA_UNITS: z.coerce.number().default(9000),
  CACHE_TTL_CHANNEL_HOURS: z.coerce.number().default(24),
  CACHE_TTL_VIDEO_HOURS: z.coerce.number().default(12),
  CACHE_TTL_SEARCH_HOURS: z.coerce.number().default(6),
  TRANSCRIPT_MODE: z.string().default("provided_text"),
  PUBLIC_TRANSCRIPT_ADAPTER_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | null = null;

export function loadEnv(): Env {
  if (cachedEnv) return cachedEnv;
  cachedEnv = envSchema.parse(process.env);
  return cachedEnv;
}

export function getTranscriptModes(): string[] {
  return loadEnv()
    .TRANSCRIPT_MODE.split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}
