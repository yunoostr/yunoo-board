import type { Bot, ModelSelection, RuntimeMode } from "@yunoo/contracts";
import {
  formatModelSelectionEffort,
  REASONING_EFFORT_OPTION_IDS,
} from "@yunoo/client-runtime/state/thread-execution";
import { formatModelSlugName } from "@yunoo/shared/model";
import { useGT, useMessages } from "gt-react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { runtimeModeConfig } from "./runtimeModeConfig";

/** What a new thread for `bot` runs on, as the server works it out: `fallback` without a model of its own. */
function botSelection(
  bot: Bot,
  fallback: ModelSelection,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ModelSelection {
  const base: ModelSelection = bot.model ?? fallback;
  if (bot.effort === null) return base;
  const effort = entries
    .find((entry) => entry.instanceId === base.instanceId)
    ?.models.find((model) => model.slug === base.model)
    ?.capabilities?.optionDescriptors?.find(
      (descriptor) =>
        descriptor.type === "select" &&
        (descriptor.role === "reasoning" || REASONING_EFFORT_OPTION_IDS.includes(descriptor.id)),
    );
  if (effort === undefined) return base;
  return {
    ...base,
    options: [
      ...(base.options ?? []).filter((option) => option.id !== effort.id),
      { id: effort.id, value: bot.effort },
    ],
  };
}

/** The model, effort and permissions of a bot's thread. They are the bot's own, so nothing opens. */
export function ComposerBotRun(props: {
  readonly bot: Bot;
  /** A thread that has started keeps what it runs on; a draft takes the bot's settings. */
  readonly started: boolean;
  readonly selection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { bot, entries } = props;
  const selection = props.started ? props.selection : botSelection(bot, props.selection, entries);
  const mode = props.started ? props.runtimeMode : bot.permissions;
  const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
  const model = entry?.models.find((candidate) => candidate.slug === selection.model);
  const modelName = model
    ? getTriggerDisplayModelName(model, entry?.driverKind)
    : formatModelSlugName(selection.model);
  const effort = formatModelSelectionEffort(selection, entry?.models);
  const { icon: ModeIcon, label } = runtimeModeConfig[mode];
  const blockClass = "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap";
  const ownSettings = gt`From the settings of ${{ name: bot.name }}`;
  return (
    <>
      <SharedTooltipTrigger
        render={
          <span
            className={blockClass}
            data-composer-context-control
            data-testid="composer-bot-model"
          />
        }
        label={ownSettings}
      >
        {entry === undefined ? null : (
          <ProviderInstanceIcon
            driverKind={entry.driverKind}
            displayName={entry.displayName}
            accentColor={entry.accentColor}
            acpRegistryAgentId={entry.acpRegistryAgentId}
            acpRegistryIconUrl={entry.acpRegistryIconUrl}
            className="size-3.5"
            iconClassName="size-3.5"
          />
        )}
        <span className="min-w-0 truncate">{modelName}</span>
        {effort === null ? null : <span data-composer-effort>{effort}</span>}
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        render={
          <span
            className={blockClass}
            data-composer-context-control
            data-testid="composer-bot-permissions"
          />
        }
        label={ownSettings}
      >
        <ModeIcon aria-hidden className="size-3 shrink-0" />
        <span className="min-w-0 truncate">{m(label)}</span>
      </SharedTooltipTrigger>
    </>
  );
}
