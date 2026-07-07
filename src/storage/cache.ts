import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { loadEnv } from "../config/env.js";

export interface CacheStats {
  totalEntries: number;
  staleEntries: number;
  hitCount: number;
  missCount: number;
  hitRate: number;
}

export class ApiCache {
  private db: Database.Database;
  private hits = 0;
  private misses = 0;

  constructor(dbPath?: string) {
    const path = dbPath ?? loadEnv().CACHE_DB_PATH;
    mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.init();
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS api_cache (
        cache_key TEXT PRIMARY KEY,
        endpoint TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        response_json TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_api_cache_expires ON api_cache(expires_at);
    `);
  }

  static hashParams(params: Record<string, unknown>): string {
    const normalized = JSON.stringify(
      Object.keys(params)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = params[key];
          return acc;
        }, {}),
    );
    return createHash("sha256").update(normalized).digest("hex");
  }

  get<T>(
    endpoint: string,
    params: Record<string, unknown>,
    forceRefresh = false,
  ): { data: T | null; stale: boolean } {
    const requestHash = ApiCache.hashParams(params);
    const cacheKey = `${endpoint}:${requestHash}`;
    const now = Date.now();

    if (forceRefresh) {
      this.misses++;
      return { data: null, stale: false };
    }

    const row = this.db
      .prepare(
        `SELECT response_json, expires_at FROM api_cache WHERE cache_key = ?`,
      )
      .get(cacheKey) as { response_json: string; expires_at: number } | undefined;

    if (!row) {
      this.misses++;
      return { data: null, stale: false };
    }

    const data = JSON.parse(row.response_json) as T;
    const stale = row.expires_at < now;

    if (stale) {
      this.misses++;
      return { data, stale: true };
    }

    this.hits++;
    return { data, stale: false };
  }

  set(
    endpoint: string,
    params: Record<string, unknown>,
    response: unknown,
    ttlHours: number,
  ): void {
    const requestHash = ApiCache.hashParams(params);
    const cacheKey = `${endpoint}:${requestHash}`;
    const now = Date.now();
    const expiresAt = now + ttlHours * 60 * 60 * 1000;

    this.db
      .prepare(
        `INSERT INTO api_cache (cache_key, endpoint, request_hash, response_json, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           response_json = excluded.response_json,
           expires_at = excluded.expires_at,
           created_at = excluded.created_at`,
      )
      .run(
        cacheKey,
        endpoint,
        requestHash,
        JSON.stringify(response),
        expiresAt,
        now,
      );
  }

  getStats(): CacheStats {
    const now = Date.now();
    const total = this.db
      .prepare(`SELECT COUNT(*) as count FROM api_cache`)
      .get() as { count: number };
    const stale = this.db
      .prepare(`SELECT COUNT(*) as count FROM api_cache WHERE expires_at < ?`)
      .get(now) as { count: number };

    const totalRequests = this.hits + this.misses;
    return {
      totalEntries: total.count,
      staleEntries: stale.count,
      hitCount: this.hits,
      missCount: this.misses,
      hitRate: totalRequests > 0 ? this.hits / totalRequests : 0,
    };
  }

  close(): void {
    this.db.close();
  }
}

let cacheInstance: ApiCache | null = null;

export function getCache(): ApiCache {
  if (!cacheInstance) {
    cacheInstance = new ApiCache();
  }
  return cacheInstance;
}
