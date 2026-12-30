import { EnvironmentId, type InboxItem, InboxItemId } from "@yunoo/contracts";
import { Option, Schema } from "effect";

import { workspaceRoutesOf } from "../layout/workspace-overlay-routes";

export type InboxItemParams = {
  readonly environmentId: string;
  readonly itemId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeItemId = Schema.decodeUnknownOption(InboxItemId);

/** The ids of a link, or none when a segment is not an id: the page then reads as a missing item. */
export const parseInboxItemParams = (params: InboxItemParams) =>
  Option.all({
    environmentId: decodeEnvironmentId(params.environmentId),
    itemId: decodeItemId(params.itemId),
  });

/**
 * What a page without its item shows: a spinner while a machine has not answered, "offline" when
 * its machine is away and sent no list that holds the item, "gone" otherwise.
 */
export const missingInboxItemView = (input: {
  readonly loaded: boolean;
  readonly offline: boolean;
}): "loading" | "offline" | "gone" =>
  input.offline ? "offline" : input.loaded ? "gone" : "loading";

/** The conversation an item belongs to, opened on that item. */
export const inboxItemThread = (
  environmentId: EnvironmentId,
  item: Pick<InboxItem, "id" | "threadId">,
) => ({
  name: "Thread" as const,
  params: { environmentId, threadId: item.threadId, inboxItemId: item.id },
});

export const inboxItemKey = (environmentId: string, itemId: string) => `${environmentId}/${itemId}`;

/** The item the detail column shows: the workspace's top page, when it is an inbox item. */
export function openInboxItemKey(state: {
  readonly index: number;
  readonly routes: ReadonlyArray<{ readonly name: string; readonly params?: object | undefined }>;
}) {
  const top = workspaceRoutesOf(state.routes.slice(0, state.index + 1)).workspace.at(-1);
  if (top?.name !== "InboxItem") return null;
  const { environmentId, itemId } = (top.params ?? {}) as Partial<Record<string, unknown>>;
  return typeof environmentId === "string" && typeof itemId === "string"
    ? inboxItemKey(environmentId, itemId)
    : null;
}
