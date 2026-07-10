import type { CommentThread } from "../youtube/commentService.js";

const QUESTION_STARTERS = /^(how|what|why|when|where|who|can|could|would|should|is|are|do|does|did)\b/i;
const PRAISE_WORDS = /\b(love|amazing|awesome|great|best|thank|helpful|excellent|fantastic|brilliant)\b/i;
const OBJECTION_WORDS = /\b(wrong|bad|boring|waste|disagree|misleading|clickbait|overrated|hate|terrible)\b/i;
const REQUEST_PATTERNS = /\b(please|can you|could you|make a video|do a video|cover|tutorial on|explain)\b/i;
const PRODUCT_PATTERNS = /\b(buy|price|link|affiliate|discount|coupon|where to get)\b/i;

export interface CommentAnalysis {
  totalComments: number;
  totalLikes: number;
  averageLikes: number;
  questionCount: number;
  praiseCount: number;
  objectionCount: number;
  requestCount: number;
  productMentionCount: number;
  topQuestions: Array<{ text: string; likeCount: number }>;
  topPraise: Array<{ text: string; likeCount: number }>;
  topObjections: Array<{ text: string; likeCount: number }>;
  contentIdeas: Array<{ idea: string; signal: string; likeCount: number }>;
  recurringPhrases: Array<{ phrase: string; count: number }>;
  sentimentSummary: {
    positiveRatio: number;
    negativeRatio: number;
    neutralRatio: number;
  };
}

function extractBigrams(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3);
  const bigrams: string[] = [];
  for (let i = 0; i < words.length - 1; i++) {
    bigrams.push(`${words[i]} ${words[i + 1]}`);
  }
  return bigrams;
}

export function analyzeComments(comments: CommentThread[]): CommentAnalysis {
  if (comments.length === 0) {
    return {
      totalComments: 0,
      totalLikes: 0,
      averageLikes: 0,
      questionCount: 0,
      praiseCount: 0,
      objectionCount: 0,
      requestCount: 0,
      productMentionCount: 0,
      topQuestions: [],
      topPraise: [],
      topObjections: [],
      contentIdeas: [],
      recurringPhrases: [],
      sentimentSummary: { positiveRatio: 0, negativeRatio: 0, neutralRatio: 0 },
    };
  }

  const questions = comments.filter(
    (c) => c.text.includes("?") || QUESTION_STARTERS.test(c.text.trim()),
  );
  const praise = comments.filter((c) => PRAISE_WORDS.test(c.text));
  const objections = comments.filter((c) => OBJECTION_WORDS.test(c.text));
  const requests = comments.filter((c) => REQUEST_PATTERNS.test(c.text));
  const productMentions = comments.filter((c) => PRODUCT_PATTERNS.test(c.text));

  const totalLikes = comments.reduce((s, c) => s + c.likeCount, 0);
  const positive = praise.length;
  const negative = objections.length;
  const neutral = comments.length - positive - negative;

  const phraseCounts = new Map<string, number>();
  for (const comment of comments) {
    for (const bigram of extractBigrams(comment.text)) {
      phraseCounts.set(bigram, (phraseCounts.get(bigram) ?? 0) + 1);
    }
  }

  const recurringPhrases = [...phraseCounts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([phrase, count]) => ({ phrase, count }));

  const contentIdeas = [
    ...questions
      .sort((a, b) => b.likeCount - a.likeCount)
      .slice(0, 5)
      .map((c) => ({
        idea: c.text.slice(0, 200),
        signal: "audience_question",
        likeCount: c.likeCount,
      })),
    ...requests
      .sort((a, b) => b.likeCount - a.likeCount)
      .slice(0, 5)
      .map((c) => ({
        idea: c.text.slice(0, 200),
        signal: "video_request",
        likeCount: c.likeCount,
      })),
  ].slice(0, 10);

  return {
    totalComments: comments.length,
    totalLikes,
    averageLikes: Math.round((totalLikes / comments.length) * 10) / 10,
    questionCount: questions.length,
    praiseCount: praise.length,
    objectionCount: objections.length,
    requestCount: requests.length,
    productMentionCount: productMentions.length,
    topQuestions: questions
      .sort((a, b) => b.likeCount - a.likeCount)
      .slice(0, 5)
      .map((c) => ({ text: c.text.slice(0, 300), likeCount: c.likeCount })),
    topPraise: praise
      .sort((a, b) => b.likeCount - a.likeCount)
      .slice(0, 5)
      .map((c) => ({ text: c.text.slice(0, 300), likeCount: c.likeCount })),
    topObjections: objections
      .sort((a, b) => b.likeCount - a.likeCount)
      .slice(0, 5)
      .map((c) => ({ text: c.text.slice(0, 300), likeCount: c.likeCount })),
    contentIdeas,
    recurringPhrases,
    sentimentSummary: {
      positiveRatio: Math.round((positive / comments.length) * 100) / 100,
      negativeRatio: Math.round((negative / comments.length) * 100) / 100,
      neutralRatio: Math.round((neutral / comments.length) * 100) / 100,
    },
  };
}

export function findContentIdeasFromComments(
  comments: CommentThread[],
): Array<{ idea: string; signal: string; likeCount: number; priority: number }> {
  const analysis = analyzeComments(comments);
  return analysis.contentIdeas.map((item, index) => ({
    ...item,
    priority: Math.max(1, 10 - index),
  }));
}
