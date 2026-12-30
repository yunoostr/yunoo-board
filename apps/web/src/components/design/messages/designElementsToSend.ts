/** The elements a message points at, checked and brought up to date as it is sent. */
import type { DesignFile } from "@yunoo/client-runtime/state/design";
import type {
  DesignElementContextRecord,
  DesignTarget,
  EnvironmentId,
  ProjectId,
  ServerConfig,
  ThreadId,
} from "@yunoo/contracts";
import { collectComposerContextReferences } from "@yunoo/shared/composerContextReferences";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { designEnvironment } from "~/state/design";

import { designAvailability } from "@yunoo/client-runtime/state/design-availability";
import { designElementRecord } from "@yunoo/client-runtime/state/design-comments";
import { designElementLook, isSameDesign } from "./designElementRecord";

export interface DesignElementsReader {
  readonly environmentId: EnvironmentId;
  /** The one file the agent that gets the message can open. */
  readonly design: DesignTarget;
  /** Only bots have the tools that open a design. */
  readonly isForBot: boolean;
  readonly serverConfig: Pick<ServerConfig, "environment" | "settings"> | null;
}

export type DesignElementsToSend =
  | { readonly type: "ready"; readonly records: DesignElementContextRecord[] }
  | {
      readonly type: "refused";
      readonly reason: "deleted" | "off" | "no-bot" | "elsewhere";
      readonly record: DesignElementContextRecord;
    };

/** Null while this device does not have the file. */
const readFile = ({
  environmentId,
  design,
}: Pick<DesignElementContextRecord, "environmentId" | "design">): DesignFile | null =>
  AsyncResult.getOrElse(
    appAtomRegistry.get(designEnvironment.file({ environmentId, input: { target: design } })),
    () => null,
  );

export function designElementsToSend(
  text: string,
  records: ReadonlyArray<DesignElementContextRecord>,
  reader: DesignElementsReader,
  read: typeof readFile = readFile,
): DesignElementsToSend {
  if (records.length === 0) return { type: "ready", records: [] };
  const wanted = new Set(collectComposerContextReferences(text).map(({ contextId }) => contextId));
  const ready: DesignElementContextRecord[] = [];
  for (const record of records) {
    if (!wanted.has(record.contextId)) continue;
    const refuse = (reason: Extract<DesignElementsToSend, { type: "refused" }>["reason"]) =>
      ({ type: "refused", reason, record }) as const;
    const isHere =
      record.environmentId === reader.environmentId && isSameDesign(record.design, reader.design);
    if (!isHere) return refuse("elsewhere");
    const availability = designAvailability(reader.serverConfig);
    if (availability === "off" || availability === "unsupported") return refuse("off");
    if (!reader.isForBot) return refuse("no-bot");
    const file = read(record);
    const element = file?.elements.get(record.elementId);
    if (file !== null && element === undefined) return refuse("deleted");
    ready.push(
      element === undefined
        ? record
        : {
            ...designElementRecord({ ...record, element }),
            contextId: record.contextId,
            ...(record.commentId === undefined ? {} : { commentId: record.commentId }),
          },
    );
  }
  return { type: "ready", records: ready };
}

/** What the person reads when the message stays in the composer. */
export function designRefusalText(
  { reason, record }: Extract<DesignElementsToSend, { type: "refused" }>,
  resolve: MessageResolver,
): { readonly title: string; readonly description: string } {
  const name = record.name ?? resolve(designElementLook(record).label);
  switch (reason) {
    case "deleted":
      return {
        title: resolve(msg("This element was deleted")),
        description: resolve(
          msg`“${{ name }}” is no longer in the design. Remove its label to send your message.`,
        ),
      };
    case "off":
      return {
        title: resolve(msg("Design is turned off")),
        description: resolve(
          msg`Nobody can open “${{ name }}” now. Turn Design on in Settings, Labs, or remove its label to send your message.`,
        ),
      };
    case "no-bot":
      return {
        title: resolve(msg("Only a bot can open a design")),
        description: resolve(
          msg`This agent cannot see “${{ name }}”. Remove its label to send your message, or write to a bot.`,
        ),
      };
    case "elsewhere":
      return {
        title: resolve(msg("This element is in another design")),
        description: resolve(
          msg`“${{ name }}” cannot be opened from this thread. Remove its label to send your message.`,
        ),
      };
  }
}

/** The file a thread's agent can open. */
export const designOf = (projectId: ProjectId | null, threadId: ThreadId): DesignTarget =>
  projectId === null ? { type: "thread", threadId } : { type: "project", projectId };
