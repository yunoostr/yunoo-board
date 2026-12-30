/** What is asked about the tracks of a page, kept while the page or the panel is closed. */
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type {
  CommandId,
  DesignElementContextRecord,
  DesignTarget,
  EnvironmentId,
  MessageId,
} from "@yunoo/contracts";
import { create } from "zustand";

import { designElementContextReference } from "~/lib/composerContextRecords";
import { formatInlineContextReference } from "~/lib/composerContextReferences";

import { designElementRecord } from "@yunoo/client-runtime/state/design-comments";

interface TrackMessage {
  readonly commandId: CommandId;
  readonly messageId: MessageId;
  readonly text: string;
  readonly records: ReadonlyArray<DesignElementContextRecord>;
}
export interface TrackRequest {
  readonly words: string;
  /** What left with these words. Without an answer, the same goes again: the server does it once. */
  readonly message: TrackMessage | null;
  readonly isSending: boolean;
}
export const NO_REQUEST: TrackRequest = { words: "", message: null, isSending: false };

/** By page of an environment. */
export const useTrackRequests = create<Readonly<Record<string, TrackRequest>>>(() => ({}));

/** The words, after the tracks they are about, which a bot finds by their labels. */
export function trackMessage(
  words: string,
  {
    title,
    ids,
    environmentId,
    design,
    elements,
  }: {
    readonly title: string;
    /** From left to right. */
    readonly ids: ReadonlyArray<string>;
    readonly environmentId: EnvironmentId;
    readonly design: DesignTarget;
    /** The ones the server has: a message cannot point at another. */
    readonly elements: DesignElements;
  },
): Pick<TrackMessage, "text" | "records"> {
  const records = ids.flatMap((id) => {
    const element = elements.get(id);
    return element === undefined ? [] : designElementRecord({ environmentId, design, element });
  });
  const labels = records.map((record) =>
    formatInlineContextReference(designElementContextReference(record)),
  );
  return { text: `${title} ${labels.join(", ")}\n\n${words.trim()}`, records };
}
