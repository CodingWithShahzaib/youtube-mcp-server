import { getCache } from "../storage/cache.js";

/**
 * YouTube search autocomplete. Costs no Data API quota and reflects what
 * people actually type into YouTube search, which makes it the most honest
 * free demand signal available without a paid clickstream dataset.
 */

const SUGGEST_URL = "https://suggestqueries.google.com/complete/search";
const SUGGEST_TTL_HOURS = 24;
const REQUEST_TIMEOUT_MS = 6000;

export const QUESTION_PREFIXES = ["how to", "what is", "why", "can you", "is"];
export const MODIFIER_SUFFIXES = ["for beginners", "vs", "for", "without", "tutorial", "2026"];
const ALPHABET = "abcdefghijklmnopqrstuvwxyz".split("");

export interface SuggestOptions {
  hl?: string;
  gl?: string;
  forceRefresh?: boolean;
}

export interface ExpandedSuggestion {
  keyword: string;
  /** Number of probe queries that returned this suggestion. */
  hits: number;
  /** Best (lowest) position seen, 1-based. */
  bestRank: number;
  /** 0-100, higher = surfaced more often and higher up. */
  score: number;
  kind: "completion" | "question" | "modifier" | "alphabet";
}

export interface DemandSignal {
  keyword: string;
  /** Query typed to see whether YouTube completes to the keyword. */
  probe: string;
  /** 1-based position of the keyword in the probe's suggestions, or null. */
  rankForPrefix: number | null;
  /** How many suggestions extend the full keyword (0-10+). */
  completionCount: number;
  /** 0-100 derived from the two measurements above. */
  score: number;
  interpretation: string;
}

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

/**
 * Parse both the JSON (`client=firefox`) and JSONP (`client=youtube`) shapes:
 *   ["query", ["a", "b"]]
 *   window.google.ac.h(["query", [["a", 0, [512]], ["b", 0]], {...}])
 */
export function parseSuggestResponse(body: string): string[] {
  let text = body.trim();
  const open = text.indexOf("(");
  if (!text.startsWith("[") && open >= 0 && text.endsWith(")")) {
    text = text.slice(open + 1, -1);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed) || !Array.isArray(parsed[1])) return [];
  const out: string[] = [];
  for (const item of parsed[1] as unknown[]) {
    const value = Array.isArray(item) ? item[0] : item;
    if (typeof value === "string" && value.trim()) out.push(value.trim().toLowerCase());
  }
  return [...new Set(out)];
}

/** Pick a shorter query that a searcher would type on the way to `keyword`. */
export function demandProbe(keyword: string): string {
  const k = keyword.trim().toLowerCase().replace(/\s+/g, " ");
  const words = k.split(" ");
  if (words.length > 1) {
    const last = words[words.length - 1];
    return `${words.slice(0, -1).join(" ")} ${last.slice(0, Math.min(2, last.length))}`;
  }
  return k.slice(0, Math.max(2, Math.ceil(k.length / 2)));
}

export function scoreDemand(
  keyword: string,
  probe: string,
  probeSuggestions: string[],
  keywordSuggestions: string[],
): DemandSignal {
  const k = keyword.trim().toLowerCase().replace(/\s+/g, " ");
  const idx = probeSuggestions.indexOf(k);
  const rankForPrefix = idx >= 0 ? idx + 1 : null;
  const completionCount = keywordSuggestions.filter(
    (s) => s !== k && s.startsWith(`${k} `),
  ).length;

  // Ranking for a shorter prefix is the strongest signal (YouTube orders by
  // popularity); having many completions shows an active long tail.
  const rankPart = rankForPrefix ? Math.round(60 * (1 - (rankForPrefix - 1) / 10)) : 0;
  const completionPart = Math.round(Math.min(completionCount, 10) * 4);
  const score = Math.min(100, rankPart + completionPart);

  let interpretation: string;
  if (rankForPrefix && rankForPrefix <= 3) {
    interpretation = `YouTube suggests "${k}" at #${rankForPrefix} after typing "${probe}": a heavily searched phrase.`;
  } else if (rankForPrefix) {
    interpretation = `YouTube suggests "${k}" at #${rankForPrefix} after typing "${probe}": real, moderate search demand.`;
  } else if (completionCount >= 5) {
    interpretation = `Not suggested for "${probe}", but has ${completionCount} long-tail completions: demand sits in more specific variants.`;
  } else if (completionCount > 0) {
    interpretation = `Few autocomplete signals: niche or low-volume phrase.`;
  } else {
    interpretation = `No autocomplete signals: few people search this exact phrase. Consider a variant from suggestions.`;
  }

  return { keyword: k, probe, rankForPrefix, completionCount, score, interpretation };
}

export class SuggestService {
  constructor(private fetchImpl: FetchLike = fetch as unknown as FetchLike) {}

  async getSuggestions(query: string, options: SuggestOptions = {}): Promise<string[]> {
    const hl = options.hl ?? "en";
    const gl = (options.gl ?? "US").toUpperCase();
    const params = { q: query.trim().toLowerCase(), hl, gl };
    const cache = getCache();
    const cached = cache.get<string[]>("suggest", params, options.forceRefresh);
    if (cached.data && !cached.stale) return cached.data;

    const url = `${SUGGEST_URL}?${new URLSearchParams({
      client: "firefox",
      ds: "yt",
      ...params,
    }).toString()}`;
    const response = await this.fetchImpl(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Autocomplete request failed (${response.status})`);
    }
    const suggestions = parseSuggestResponse(await response.text());
    cache.set("suggest", params, suggestions, SUGGEST_TTL_HOURS);
    return suggestions;
  }

  async measureDemand(keyword: string, options: SuggestOptions = {}): Promise<DemandSignal> {
    const probe = demandProbe(keyword);
    const [probeSuggestions, keywordSuggestions] = await Promise.all([
      this.getSuggestions(probe, options),
      this.getSuggestions(keyword, options),
    ]);
    return scoreDemand(keyword, probe, probeSuggestions, keywordSuggestions);
  }

  /**
   * Expand a seed into long-tail keywords by probing autocomplete with
   * question prefixes, modifiers, and optionally "seed a".."seed z".
   */
  async expand(
    seed: string,
    options: SuggestOptions & { alphabet?: boolean; questions?: boolean; modifiers?: boolean } = {},
  ): Promise<{ suggestions: ExpandedSuggestion[]; probes: number; failedProbes: number }> {
    const s = seed.trim().toLowerCase();
    const probes: Array<{ query: string; kind: ExpandedSuggestion["kind"] }> = [
      { query: s, kind: "completion" },
    ];
    if (options.questions !== false) {
      for (const p of QUESTION_PREFIXES) probes.push({ query: `${p} ${s}`, kind: "question" });
    }
    if (options.modifiers !== false) {
      for (const m of MODIFIER_SUFFIXES) probes.push({ query: `${s} ${m}`, kind: "modifier" });
    }
    if (options.alphabet) {
      for (const letter of ALPHABET) probes.push({ query: `${s} ${letter}`, kind: "alphabet" });
    }

    const found = new Map<string, { hits: number; bestRank: number; kind: ExpandedSuggestion["kind"] }>();
    let failed = 0;
    const concurrency = 4;
    for (let i = 0; i < probes.length; i += concurrency) {
      const batch = probes.slice(i, i + concurrency);
      const results = await Promise.allSettled(
        batch.map((p) => this.getSuggestions(p.query, options)),
      );
      results.forEach((result, j) => {
        if (result.status === "rejected") {
          failed += 1;
          return;
        }
        result.value.forEach((keyword, rank) => {
          if (keyword === s) return;
          const prev = found.get(keyword);
          if (prev) {
            prev.hits += 1;
            prev.bestRank = Math.min(prev.bestRank, rank + 1);
          } else {
            found.set(keyword, { hits: 1, bestRank: rank + 1, kind: batch[j].kind });
          }
        });
      });
    }

    if (failed === probes.length) {
      throw new Error("All autocomplete requests failed");
    }

    const suggestions = [...found.entries()]
      .map(([keyword, v]) => ({
        keyword,
        hits: v.hits,
        bestRank: v.bestRank,
        kind: /^(how|what|why|can|is|when|where|which|who|do|does|should)\b/.test(keyword)
          ? ("question" as const)
          : v.kind,
        score: Math.min(100, Math.round((11 - Math.min(v.bestRank, 10)) * 7 + (v.hits - 1) * 15)),
      }))
      .sort((a, b) => b.score - a.score || a.keyword.localeCompare(b.keyword));

    return { suggestions, probes: probes.length, failedProbes: failed };
  }
}

let instance: SuggestService | null = null;

export function getSuggestService(): SuggestService {
  if (!instance) instance = new SuggestService();
  return instance;
}
