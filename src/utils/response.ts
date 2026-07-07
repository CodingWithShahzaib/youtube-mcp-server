import { randomUUID } from "node:crypto";

export interface ToolResponse<T = unknown> {
  data: T;
  summary: string;
  sources: SourceEntry[];
  warnings: string[];
}

export interface SourceEntry {
  type: string;
  endpoint?: string;
  url?: string;
  timestamp: string;
  provenance?: string;
}

export function createToolResponse<T>(
  data: T,
  summary: string,
  sources: SourceEntry[] = [],
  warnings: string[] = [],
): ToolResponse<T> {
  return { data, summary, sources, warnings };
}

export function createSource(
  type: string,
  opts: Partial<Omit<SourceEntry, "type" | "timestamp">> = {},
): SourceEntry {
  return {
    type,
    timestamp: new Date().toISOString(),
    ...opts,
  };
}

export function formatToolResult<T>(response: ToolResponse<T>): string {
  return JSON.stringify(response, null, 2);
}

export function requestId(): string {
  return randomUUID();
}

export interface StructuredError {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export function structuredError(
  code: string,
  message: string,
  retryable = false,
  details?: Record<string, unknown>,
): StructuredError {
  return { code, message, retryable, details };
}

export class AppError extends Error {
  constructor(
    public readonly error: StructuredError,
  ) {
    super(error.message);
    this.name = "AppError";
  }
}
