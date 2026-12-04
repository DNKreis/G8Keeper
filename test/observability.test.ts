import { describe, expect, it } from "vitest";
import { describePath } from "../src/observability.ts";

// SEQUENCE_PATHS in the tests: /seg-aaa111,/seg-bbb222,/seg-ccc333 (see vitest.config.ts).
describe("describePath", () => {
  it("replaces a segment, at any position, with <step>", () => {
    expect(describePath("/seg-aaa111")).toBe("<step>");
    expect(describePath("/seg-ccc333")).toBe("<step>");
  });

  it.each([
    ["a trailing slash", "/seg-aaa111/"],
    ["a different case", "/SEG-AAA111"],
    ["percent-encoding", "/seg%2Daaa111"],
    ["a typo", "/seg-aab111"],
    ["two typos", "/seg-aa111x"],
    ["a missing character", "/seg-aaa11"],
    ["a segment inside a longer path", "/foo/seg-bbb222/bar"],
    ["a truncated segment", "/seg-bbb"],
    ["an invalid encoding around a segment", "/%E0%A4%A/seg-ccc333"],
  ])("masks a path close to a segment: %s", (_case, path) => {
    expect(describePath(path)).toBe("<masked>");
  });

  it("keeps other paths, truncated", () => {
    expect(describePath("/")).toBe("/");
    expect(describePath("/wp-login.php")).toBe("/wp-login.php");
    expect(describePath("/seg")).toBe("/seg");
    expect(describePath("/seg-xyz987")).toBe("/seg-xyz987");
    expect(describePath(`/${"a".repeat(300)}`)).toBe(`/${"a".repeat(199)}…`);
  });
});
