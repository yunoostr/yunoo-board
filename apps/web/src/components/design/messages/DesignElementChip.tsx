import type { DesignFile } from "@yunoo/client-runtime/state/design";
import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { DesignElement, DesignElementContextRecord, ScopedThreadRef } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { use } from "react";

import { RemoveContextChipContext } from "~/components/composerContextActions";
import { ContextChip, ContextChipAction, ContextChipLabel } from "~/components/ContextChip";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useRightPanelStore } from "~/rightPanelStore";
import { designEnvironment } from "~/state/design";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuerySelector } from "~/state/query";

import { designAvailability } from "@yunoo/client-runtime/state/design-availability";
import { designElementRecord } from "@yunoo/client-runtime/state/design-comments";
import { designElementLook } from "./designElementRecord";
import { requestDesignElement } from "./designElementRequest";

/** The element as it is now. Null once deleted, undefined while this device does not have the file. */
function useElementNow({
  environmentId,
  design,
  elementId,
}: DesignElementContextRecord): DesignElement | null | undefined {
  const config = useServerConfigs().get(environmentId) ?? null;
  const isOn = designAvailability(config) === "on";
  return useEnvironmentQuerySelector(
    isOn ? designEnvironment.file({ environmentId, input: { target: design } }) : null,
    (result: AsyncResult.AsyncResult<DesignFile | null, unknown>) => {
      const file = AsyncResult.getOrElse(result, () => null);
      return file === null ? undefined : (file.elements.get(elementId) ?? null);
    },
  );
}

/** In the message being written: it follows the element, and can be taken away. */
export function ComposerDesignElementChip({
  record,
}: {
  readonly record: DesignElementContextRecord;
}) {
  const gt = useGT();
  const messages = useMessages();
  const remove = use(RemoveContextChipContext);
  const element = useElementNow(record);
  const isDeleted = element === null;
  const shown = element ? designElementRecord({ ...record, element }) : record;
  const { icon: Icon, label } = designElementLook(shown);
  const kind = messages(label);
  const name = shown.name ?? kind;
  return (
    <ContextChip
      kind="element"
      {...(isDeleted ? { state: "invalid" as const } : {})}
      contentEditable={false}
      data-design-element-chip={record.elementId}
    >
      <SharedTooltipTrigger
        render={
          <span className="inline-flex min-w-0 items-center gap-[0.2em]">
            <Icon aria-hidden />
            <ContextChipLabel>{isDeleted ? gt`${{ name }}, deleted` : name}</ContextChipLabel>
          </span>
        }
        label={
          isDeleted
            ? gt`This element was deleted. Remove its label to send your message.`
            : gt`${{ kind }} selected in Design`
        }
      />
      {remove === null ? null : (
        <ContextChipAction aria-label={gt`Remove ${{ name }}`} onClick={remove}>
          <XIcon />
        </ContextChipAction>
      )}
    </ContextChip>
  );
}

/** In a sent message: as it was then, and a way back to it. */
export function SentDesignElementChip({
  record,
  threadRef,
  copyMarkdown,
}: {
  readonly record: DesignElementContextRecord;
  readonly threadRef: ScopedThreadRef | null;
  readonly copyMarkdown: string;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { icon: Icon, label } = designElementLook(record);
  const name = record.name ?? messages(label);
  const show = () => {
    if (threadRef === null) return;
    const { environmentId, design, elementId } = record;
    requestDesignElement({
      environmentId,
      design,
      elementId,
      threadKey: scopedThreadKey(threadRef),
    });
    useRightPanelStore.getState().open(threadRef, "design");
  };
  return (
    <SharedTooltipTrigger
      render={
        <ContextChip
          kind="element"
          render={<button type="button" disabled={threadRef === null} />}
          aria-label={gt`Show ${{ name }} in Design`}
          data-markdown-copy={copyMarkdown}
          onClick={show}
        >
          <Icon aria-hidden />
          <ContextChipLabel>{name}</ContextChipLabel>
        </ContextChip>
      }
      label={gt`Show in Design`}
    />
  );
}
