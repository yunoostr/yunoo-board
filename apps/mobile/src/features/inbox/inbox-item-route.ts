import { EnvironmentId, InboxItemId } from "@yunoo/contracts";
import { Option, Schema } from "effect";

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
