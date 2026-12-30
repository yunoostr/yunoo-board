/** What is read of a row of the conversation. */
interface FeedRow {
  readonly type: string;
  readonly message?: { readonly role: string };
  readonly activities?: ReadonlyArray<{
    readonly projectedItem: {
      readonly item: {
        readonly type: string;
        readonly id: string;
        readonly streaming?: boolean;
        readonly markdown?: string;
      };
    };
  }>;
}

/** The plan a conversation ends on while nothing was said about it. Null when none waits. */
export function waitingPlan(
  feed: ReadonlyArray<FeedRow>,
): { readonly id: string; readonly markdown: string } | null {
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const row = feed[index];
    if (row?.type === "message" && row.message?.role === "user") return null;
    const item = row?.activities?.[0]?.projectedItem.item;
    if (item?.type !== "proposed_plan") continue;
    return item.streaming || !item.markdown?.trim()
      ? null
      : { id: item.id, markdown: item.markdown };
  }
  return null;
}
