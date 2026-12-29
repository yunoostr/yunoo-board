import { describe, expect, it } from "vite-plus/test";

import { leadingHeadingGap, mobileReplyTypography } from "./mobileReplyTypography.ts";

describe("a reply on a phone", () => {
  it.each([12, 16, 22])("sets sections further apart than their lines at %i points", (size) => {
    const reply = mobileReplyTypography(size);
    expect(reply.sectionGap).toBeGreaterThan(reply.paragraphGap);
    expect(reply.paragraphGap).toBeGreaterThan(reply.headingGap);
    expect(reply.lineHeight).toBeGreaterThan(size * 1.4);
    expect(reply.headingSizes).toHaveLength(6);
    expect(Math.min(...reply.headingSizes)).toBe(size);
  });

  it("pulls up only a reply that opens with a heading", () => {
    expect(leadingHeadingGap("## Done\n\nText", 28)).toBe(28);
    expect(leadingHeadingGap("\n\n# Done", 28)).toBe(28);
    expect(leadingHeadingGap("Text\n\n## Done", 28)).toBe(0);
    expect(leadingHeadingGap("#hashtag", 28)).toBe(0);
    expect(leadingHeadingGap("", 28)).toBe(0);
  });
});
