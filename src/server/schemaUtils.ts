import { ZodError, z } from "zod";

export function formatZodError(error: ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "input";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

function cloneArgs(val: unknown): Record<string, unknown> {
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    return {};
  }
  return { ...(val as Record<string, unknown>) };
}

/** Accept `video` as alias for `videos: [video]` */
export function withVideoListAlias<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((val) => {
    const obj = cloneArgs(val);
    if (typeof obj.video === "string" && obj.video.length > 0 && !obj.videos) {
      obj.videos = [obj.video];
    }
    return obj;
  }, schema);
}

/** Accept a single string where an array is expected */
export function withStringArrayAlias<T extends z.ZodTypeAny>(
  schema: T,
  field: string,
) {
  return z.preprocess((val) => {
    const obj = cloneArgs(val);
    const value = obj[field];
    if (typeof value === "string" && value.length > 0) {
      obj[field] = [value];
    }
    return obj;
  }, schema);
}

/** Normalize empty region codes to undefined so defaults apply */
export function regionCodeSchema(defaultCode = "US") {
  return z.preprocess(
    (val) => (typeof val === "string" && val.trim().length === 0 ? undefined : val),
    z.string().length(2).optional().default(defaultCode),
  );
}

/** Coerce numeric strings from MCP clients */
export function coerceNumber(min?: number, max?: number) {
  let schema = z.coerce.number();
  if (min !== undefined) schema = schema.min(min);
  if (max !== undefined) schema = schema.max(max);
  return schema.optional();
}

export function coerceInt(min?: number, max?: number, defaultValue?: number) {
  let schema = z.coerce.number().int();
  if (min !== undefined) schema = schema.min(min);
  if (max !== undefined) schema = schema.max(max);
  if (defaultValue !== undefined) {
    return schema.default(defaultValue);
  }
  return schema;
}
