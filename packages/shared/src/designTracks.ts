/** Tracks: frames side by side that are each a direction for the same thing, until one is kept. */
import type { DesignElement, DesignOperation } from "@yunoo/contracts";

/** What a track says of its idea, empty when it says nothing. Null for what is no track. */
export const designTrackOf = ({ type, props }: DesignElement): string | null =>
  type === "frame" && typeof props.track === "string" ? props.track.trim() : null;

/** Whether a batch keeps one track and deletes others: what was there before must stay in reach. */
export const keepsDesignTrack = (operations: ReadonlyArray<DesignOperation>): boolean =>
  operations.some(({ type }) => type === "delete") &&
  operations.some((operation) => operation.type === "update" && operation.props.track === null);
