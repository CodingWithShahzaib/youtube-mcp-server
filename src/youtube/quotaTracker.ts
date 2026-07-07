import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadEnv } from "../config/env.js";
import { QUOTA_COSTS } from "../config/defaults.js";

export interface QuotaStatus {
  dailyLimit: number;
  usedToday: number;
  remaining: number;
  byEndpoint: Record<string, number>;
  date: string;
}

export class QuotaTracker {
  private db: Database.Database;
  private dailyLimit: number;

  constructor(dbPath?: string) {
    const path = dbPath ?? loadEnv().CACHE_DB_PATH;
    mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.dailyLimit = loadEnv().MAX_DAILY_QUOTA_UNITS;
    this.init();
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS quota_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        endpoint TEXT NOT NULL,
        estimated_cost INTEGER NOT NULL,
        request_id TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quota_events_created ON quota_events(created_at);
    `);
  }

  private todayStart(): number {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }

  record(endpoint: string, requestId?: string, cost?: number): number {
    const estimatedCost = cost ?? QUOTA_COSTS[endpoint] ?? 1;
    this.db
      .prepare(
        `INSERT INTO quota_events (endpoint, estimated_cost, request_id, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(endpoint, estimatedCost, requestId ?? null, Date.now());
    return estimatedCost;
  }

  getUsedToday(): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(estimated_cost), 0) as total
         FROM quota_events WHERE created_at >= ?`,
      )
      .get(this.todayStart()) as { total: number };
    return row.total;
  }

  assertAvailable(endpoint: string): void {
    const cost = QUOTA_COSTS[endpoint] ?? 1;
    const used = this.getUsedToday();
    if (used + cost > this.dailyLimit) {
      throw new Error(
        `QUOTA_EXCEEDED: Daily quota limit reached (${used}/${this.dailyLimit} units used)`,
      );
    }
  }

  getStatus(): QuotaStatus {
    const start = this.todayStart();
    const used = this.getUsedToday();
    const rows = this.db
      .prepare(
        `SELECT endpoint, SUM(estimated_cost) as total
         FROM quota_events WHERE created_at >= ?
         GROUP BY endpoint`,
      )
      .all(start) as Array<{ endpoint: string; total: number }>;

    const byEndpoint: Record<string, number> = {};
    for (const row of rows) {
      byEndpoint[row.endpoint] = row.total;
    }

    return {
      dailyLimit: this.dailyLimit,
      usedToday: used,
      remaining: Math.max(0, this.dailyLimit - used),
      byEndpoint,
      date: new Date(start).toISOString().slice(0, 10),
    };
  }

  close(): void {
    this.db.close();
  }
}

let quotaInstance: QuotaTracker | null = null;

export function getQuotaTracker(): QuotaTracker {
  if (!quotaInstance) {
    quotaInstance = new QuotaTracker();
  }
  return quotaInstance;
}
