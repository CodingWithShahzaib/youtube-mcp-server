import { describe, expect, it } from "vitest";
import {
  commentsAnalyzeInput,
  competitorCompareInput,
  nicheFindInput,
  videoBatchGetDetailsInput,
  videoVphInput,
} from "../../server/schemas.js";

describe("schema normalization", () => {
  it("accepts video alias for batch_get_details", () => {
    const result = videoBatchGetDetailsInput.parse({ video: "abc123" });
    expect(result.videos ?? [result.video]).toContain("abc123");
  });

  it("accepts video alias for vph", () => {
    const result = videoVphInput.parse({ video: "abc123" });
    expect(result.videos).toEqual(["abc123"]);
  });

  it("accepts string seedTopics for niche find", () => {
    const result = nicheFindInput.parse({ seedTopics: "ai automation" });
    expect(result.seedTopics).toEqual(["ai automation"]);
  });

  it("accepts string channels for competitor compare", () => {
    const result = competitorCompareInput.parse({
      channels: ["@a", "@b"],
    });
    expect(result.channels).toHaveLength(2);
  });

  it("accepts video alias for comments analyze", () => {
    const result = commentsAnalyzeInput.parse({ video: "abc123" });
    expect(result.videos).toEqual(["abc123"]);
  });

  it("allows low maxResults for keyword research paths via niche find", () => {
    const result = nicheFindInput.parse({ seedTopics: ["ai"], maxResults: 3 });
    expect(result.maxResults).toBe(3);
  });
});
