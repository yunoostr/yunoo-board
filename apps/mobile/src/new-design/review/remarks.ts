import {
  pullRequestConversationThreads,
  type PullRequestActivity,
  type PullRequestConversationThread,
} from "@yunoo/contracts";

/** The remarks nobody has settled yet, in the order the host gives them. */
export function openRemarks(
  activity: Pick<PullRequestActivity, "reviewThreads" | "overviewThreads"> | null,
): ReadonlyArray<PullRequestConversationThread> {
  return activity === null
    ? []
    : pullRequestConversationThreads(activity).filter(
        (thread) => !thread.isResolved && thread.comments.length > 0,
      );
}

/** The first line of a remark that says something, without its Markdown marks. */
export function remarkLine(body: string): string {
  const lines = body.replaceAll(/<!--[\s\S]*?-->/g, "").split("\n");
  for (const line of lines) {
    if (/^\s*(```|~~~|---+\s*$)/.test(line)) continue;
    const text = line
      .replaceAll(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replaceAll(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replaceAll(/<\/?[a-z][^>]*>/gi, "")
      .replace(/^\s*(?:[>#*+-]+\s+|\d+[.)]\s+)+/, "")
      .replaceAll(/\*\*|__|`/g, "")
      .trim();
    if (text) return text;
  }
  return "";
}
