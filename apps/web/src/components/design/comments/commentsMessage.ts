/** Several comments as one message: one job for the bot, which answers each of them. */
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignElementContextRecord, DesignTarget, EnvironmentId } from "@yunoo/contracts";
import { toKindScopedComposerContextId } from "@yunoo/shared/composerContextReferences";

import { designElementContextReference } from "~/lib/composerContextRecords";
import { formatInlineContextReference } from "~/lib/composerContextReferences";

import { designElementRecord } from "../messages/designElementRecord";
import type { DesignComment } from "./commentStore";

/** The lines after the first stay in the item of the list. */
const item = (number: number, text: string) => {
  const mark = `${number}. `;
  return `${mark}${text.replaceAll("\n", `\n${" ".repeat(mark.length)}`)}`;
};

/** Comments on an element that `elements` does not have are left out. */
export function commentsMessage(
  comments: ReadonlyArray<DesignComment>,
  {
    title,
    environmentId,
    design,
    elements,
  }: {
    readonly title: string;
    readonly environmentId: EnvironmentId;
    readonly design: DesignTarget;
    /** The ones the server has. */
    readonly elements: DesignElements;
  },
): {
  readonly text: string;
  readonly records: ReadonlyArray<DesignElementContextRecord>;
  readonly commentIds: ReadonlyArray<string>;
} {
  const said = comments.flatMap(({ id, elementId, text }) => {
    const element = elements.get(elementId);
    if (element === undefined) return [];
    const record = {
      ...designElementRecord({ environmentId, design, element }),
      // Two comments can be about the same element.
      contextId: toKindScopedComposerContextId("design-element", id),
      commentId: id,
    };
    const label = formatInlineContextReference(designElementContextReference(record));
    return [{ id, record, line: `${label} ${text}` }];
  });
  return {
    text: [title, "", ...said.map(({ line }, index) => item(index + 1, line))].join("\n"),
    records: said.map(({ record }) => record),
    commentIds: said.map(({ id }) => id),
  };
}
