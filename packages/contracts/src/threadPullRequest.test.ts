import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { ThreadPullRequestLink } from "./threadPullRequest.ts";

const decodeLink = Schema.decodeUnknownSync(Schema.fromJsonString(ThreadPullRequestLink));

describe("ThreadPullRequestLink", () => {
  it("reads a link stored before bots' approvals were kept as one no bot approved", () => {
    const link = decodeLink(
      JSON.stringify({
        host: "github.com",
        repository: "acme/app",
        number: 7,
        url: "https://github.com/acme/app/pull/7",
        source: "agent",
        linkedAt: "2026-12-10T08:00:00.000Z",
        snapshot: null,
        stack: null,
      }),
    );
    expect(link.botApprovedHeadSha).toBeUndefined();
  });
});
