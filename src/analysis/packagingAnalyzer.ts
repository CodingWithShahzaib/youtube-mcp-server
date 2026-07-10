import type { VideoDetails } from "../youtube/videoService.js";
import { analyzeTitle } from "./channelAnalyzer.js";

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of",
  "with", "by", "from", "is", "are", "was", "were", "your", "this", "that",
  "video", "youtube", "channel", "watch", "subscribe", "link", "http", "https",
]);

const URL_PATTERN = /https?:\/\/[^\s]+/gi;
const TIMESTAMP_PATTERN = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;
const HASHTAG_PATTERN = /#[\w]+/g;
const CTA_PATTERN = /\b(subscribe|like|comment|follow|check out|link in|download|sign up|join|buy|shop)\b/gi;

export interface DescriptionAnalysis {
  videoId?: string;
  length: number;
  lineCount: number;
  wordCount: number;
  linkCount: number;
  links: string[];
  timestampCount: number;
  timestamps: string[];
  hashtagCount: number;
  hashtags: string[];
  ctaCount: number;
  ctas: string[];
  keywordDensity: Array<{ word: string; count: number }>;
  hasChapters: boolean;
  hasSocialLinks: boolean;
  hasAffiliateDisclosure: boolean;
  seoScore: number;
  structure: string[];
  warnings: string[];
}

export function analyzeDescription(
  description: string,
  title?: string,
  videoId?: string,
): DescriptionAnalysis {
  const links = [...description.matchAll(URL_PATTERN)].map((m) => m[0]);
  const timestamps = [...description.matchAll(TIMESTAMP_PATTERN)].map((m) => m[0]);
  const hashtags = [...description.matchAll(HASHTAG_PATTERN)].map((m) => m[0]);
  const ctas = [...description.matchAll(CTA_PATTERN)].map((m) => m[0].toLowerCase());

  const words = description
    .toLowerCase()
    .replace(/[^\w\s#]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));

  const wordCounts = new Map<string, number>();
  for (const word of words) {
    wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
  }

  const titleWords = title
    ? title.toLowerCase().split(/\s+/).filter((w) => w.length > 2)
    : [];

  const keywordDensity = [...wordCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([word, count]) => ({ word, count }));

  const hasChapters = timestamps.length >= 3;
  const hasSocialLinks = links.some((l) =>
    /twitter|instagram|tiktok|discord|patreon|facebook/i.test(l),
  );
  const hasAffiliateDisclosure = /\b(affiliate|sponsor|paid partnership|#ad)\b/i.test(
    description,
  );

  const structure: string[] = [];
  if (description.trim().length > 0) structure.push("opening_text");
  if (links.length > 0) structure.push("links_section");
  if (timestamps.length > 0) structure.push("timestamps");
  if (hashtags.length > 0) structure.push("hashtags");
  if (ctas.length > 0) structure.push("ctas");

  const warnings: string[] = [];
  if (description.length < 100) warnings.push("Description is very short; may hurt SEO");
  if (description.length > 5000) warnings.push("Description may be truncated in search");
  if (timestamps.length === 0) warnings.push("No timestamps detected");
  if (ctas.length === 0) warnings.push("No CTAs detected");
  if (titleWords.length > 0) {
    const titleInDesc = titleWords.filter((w) => description.toLowerCase().includes(w));
    if (titleInDesc.length < titleWords.length * 0.3) {
      warnings.push("Title keywords underrepresented in description");
    }
  }

  let seoScore = 40;
  if (description.length >= 200 && description.length <= 3000) seoScore += 15;
  if (timestamps.length >= 3) seoScore += 15;
  if (links.length >= 1 && links.length <= 8) seoScore += 10;
  if (ctas.length >= 1) seoScore += 10;
  if (hashtags.length >= 1 && hashtags.length <= 5) seoScore += 5;
  if (hasAffiliateDisclosure) seoScore += 5;

  return {
    videoId,
    length: description.length,
    lineCount: description.split("\n").filter((l) => l.trim()).length,
    wordCount: words.length,
    linkCount: links.length,
    links: links.slice(0, 10),
    timestampCount: timestamps.length,
    timestamps: timestamps.slice(0, 20),
    hashtagCount: hashtags.length,
    hashtags: hashtags.slice(0, 10),
    ctaCount: ctas.length,
    ctas: [...new Set(ctas)].slice(0, 10),
    keywordDensity,
    hasChapters,
    hasSocialLinks,
    hasAffiliateDisclosure,
    seoScore: Math.min(100, seoScore),
    structure,
    warnings,
  };
}

export interface RecommendedTag {
  tag: string;
  frequency: number;
  avgViews: number;
  score: number;
}

export function recommendTagsFromVideos(
  videos: VideoDetails[],
  seedKeyword?: string,
): RecommendedTag[] {
  const tagStats = new Map<string, { count: number; totalViews: number }>();

  for (const video of videos) {
    const tags = video.tags ?? [];
    for (const tag of tags) {
      const key = tag.toLowerCase();
      const existing = tagStats.get(key) ?? { count: 0, totalViews: 0 };
      existing.count += 1;
      existing.totalViews += video.statistics.viewCount;
      tagStats.set(key, existing);
    }

    const titleWords = video.title
      .toLowerCase()
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !STOP_WORDS.has(w));
    for (const word of titleWords) {
      const existing = tagStats.get(word) ?? { count: 0, totalViews: 0 };
      existing.count += 1;
      existing.totalViews += video.statistics.viewCount;
      tagStats.set(word, existing);
    }
  }

  const maxFreq = Math.max(...[...tagStats.values()].map((s) => s.count), 1);

  return [...tagStats.entries()]
    .map(([tag, stats]) => {
      const avgViews = stats.totalViews / stats.count;
      const freqScore = (stats.count / maxFreq) * 50;
      const viewScore = Math.min(50, (avgViews / 100000) * 50);
      const seedBoost =
        seedKeyword && tag.includes(seedKeyword.toLowerCase().split(" ")[0]!) ? 10 : 0;
      return {
        tag,
        frequency: stats.count,
        avgViews: Math.round(avgViews),
        score: Math.round(freqScore + viewScore + seedBoost),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 25);
}

export interface TitleFormula {
  formula: string;
  count: number;
  percentage: number;
  examples: string[];
}

export function detectTitleFormulas(titles: string[]): TitleFormula[] {
  const formulas: Array<{ name: string; test: (t: string) => boolean }> = [
    { name: "how-to", test: (t) => /how to/i.test(t) },
    { name: "question", test: (t) => t.includes("?") },
    { name: "number-list", test: (t) => /\d+\s+(ways|tips|reasons|things|tools|steps)/i.test(t) },
    { name: "comparison", test: (t) => /\bvs\.?\b/i.test(t) },
    { name: "review", test: (t) => /\b(review|honest|worth it)\b/i.test(t) },
    { name: "tutorial", test: (t) => /\b(tutorial|guide|walkthrough|step by step)\b/i.test(t) },
    { name: "emotional-hook", test: (t) => /\b(shocking|secret|never|always|ultimate|insane|crazy)\b/i.test(t) },
    { name: "year-specific", test: (t) => /\b20\d{2}\b/.test(t) },
    { name: "i-tried", test: (t) => /\bi (tried|tested|built|made)\b/i.test(t) },
  ];

  const total = titles.length || 1;
  const results: TitleFormula[] = [];

  for (const { name, test } of formulas) {
    const matches = titles.filter(test);
    if (matches.length > 0) {
      results.push({
        formula: name,
        count: matches.length,
        percentage: Math.round((matches.length / total) * 100),
        examples: matches.slice(0, 3),
      });
    }
  }

  return results.sort((a, b) => b.count - a.count);
}

export function scorePackaging(video: VideoDetails) {
  const titleAnalysis = analyzeTitle(video.title);
  const descAnalysis = analyzeDescription(video.description, video.title, video.videoId);
  return {
    videoId: video.videoId,
    title: titleAnalysis,
    description: descAnalysis,
    overallPackagingScore: Math.round((titleAnalysis.score + descAnalysis.seoScore) / 2),
    tagCount: video.tags?.length ?? 0,
  };
}
