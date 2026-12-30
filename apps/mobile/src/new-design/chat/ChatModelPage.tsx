import { getProviderOptionCurrentValue } from "@yunoo/shared/model";
import type { RuntimeMode } from "@yunoo/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";
import { View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import * as Dialog from "../../components/ui/Dialog";
import {
  type ExistingThreadSettingsRouteParams,
  ThreadSettingsSessionProvider,
  type ThreadSettingsSessionProps,
  useExistingThreadSettings,
  useNewTaskThreadSettings,
  useThreadSettingsSession,
} from "../../features/threads/ThreadSettingsSheet";
import { selectableChoices } from "../../features/threads/thread-settings-options";
import type { ModelOption } from "../../lib/modelOptions";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { isComposerDraftOpen } from "../../state/queued-run-edit";
import { ND } from "../metrics";
import { shortModelList } from "./chatModelList";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";
import { ChatSheetGap, ChatSheetLabel, ChatSheetSegments, ChatSheetTitle } from "./ChatSheet";
import { useCloseChatSheet } from "./chatContext";

interface ModelPageProps {
  readonly onBack: () => void;
  /** Opens the full settings: every model, the favorites, what else the model lets you set. */
  readonly onOpenAll: () => void;
}

/** The model, how hard it thinks and what it does without asking, for an open thread. */
export function ChatModelPage(
  props: ModelPageProps & { readonly thread: ExistingThreadSettingsRouteParams | null },
) {
  return props.thread === null ? (
    <NewTaskModelPage {...props} />
  ) : (
    <ThreadModelPage {...props} thread={props.thread} />
  );
}

function ThreadModelPage(
  props: ModelPageProps & { readonly thread: ExistingThreadSettingsRouteParams },
) {
  const settings = useExistingThreadSettings(props.thread);
  if (settings === null) return null;
  const { draftKey, ...session } = settings;
  const threadKey = scopedThreadKey(props.thread.environmentId, props.thread.threadId);
  return (
    <ModelSession
      key={draftKey}
      {...props}
      session={session}
      canKeep={() => isComposerDraftOpen(threadKey, draftKey)}
    />
  );
}

function NewTaskModelPage(props: ModelPageProps) {
  return <ModelSession {...props} session={useNewTaskThreadSettings()} canKeep={() => true} />;
}

interface ModelSessionProps extends ModelPageProps {
  readonly session: ThreadSettingsSessionProps;
  /** False once the message this page was opened for has left: its model is not the thread's. */
  readonly canKeep: () => boolean;
}

function ModelSession(props: ModelSessionProps) {
  return (
    <ThreadSettingsSessionProvider {...props.session}>
      <ModelPage {...props} />
    </ThreadSettingsSessionProvider>
  );
}

function ModelPage(props: ModelSessionProps) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const session = useThreadSettingsSession();
  // A press only tries a model, so its own settings can be chosen too. Leaving the page, whichever
  // way, keeps it.
  const keepChoice = useEffectEvent(() => {
    if (props.canKeep()) session.commitPendingModel();
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the sheet can leave by a drag, a back press or a tap beside it, and each one keeps the model
  useEffect(() => () => keepChoice(), []);

  const models = shortModelList(
    session.providerGroups,
    session.favoriteKeys,
    session.isApplied,
    session.isDisplayed,
  );
  const effort = session.promptTraits.primarySelectDescriptor;
  const effortValue =
    effort === null || effort === undefined
      ? null
      : session.promptTraits.ultrathinkPromptControlled
        ? "ultrathink"
        : (getProviderOptionCurrentValue(
            effort,
            session.displayedModelSelection,
            session.reportedModelSelection,
          ) ?? null);
  const modeLabels: Record<RuntimeMode, string> = {
    "approval-required": gt({ context: "what the bot does without asking first" })`Read`,
    "auto-accept-edits": gt({ context: "what the bot does without asking first" })`Edit`,
    auto: gt({ context: "what the bot does without asking first: it judges" })`Auto`,
    "full-access": gt({ context: "what the bot does without asking first" })`Everything`,
  };
  return (
    <>
      <ChatSheetTitle title={gt`Model`} onBack={props.onBack} />
      <View accessibilityRole="radiogroup" accessibilityLabel={gt`Model`}>
        {models.map((model) => (
          <NdRow
            key={model.key}
            leading={<ModelSign model={model} />}
            title={model.label}
            {...(model.subtitle ? { subtitle: model.subtitle } : {})}
            selected={session.isDisplayed(model)}
            trailing={
              session.isDisplayed(model) ? <NdIcon name="checkmark" size={20} /> : undefined
            }
            disabled={model.isUnavailable === true && !session.isDisplayed(model)}
            onPress={() => session.pressModel(model)}
          />
        ))}
      </View>
      <NdRow
        icon="slider.horizontal.3"
        title={gt`All models and settings`}
        onPress={() => close(props.onOpenAll)}
      />
      {effort ? (
        <>
          <ChatSheetLabel>{effort.label}</ChatSheetLabel>
          <ChatSheetSegments
            label={effort.label}
            choices={selectableChoices(effort).map(({ id, label }) => ({ value: id, label }))}
            value={typeof effortValue === "string" ? effortValue : null}
            onChange={(value) => {
              void Haptics.selectionAsync();
              if (session.promptTraits.ultrathinkInBodyText) {
                Dialog.alert(
                  gt`Reasoning controlled by prompt`,
                  gt`Your prompt contains "ultrathink" in the text. Remove it to change this option.`,
                );
                return;
              }
              session.applyOptionChange(effort.id, value);
            }}
          />
        </>
      ) : null}
      <ChatSheetLabel>{gt`What it does without asking`}</ChatSheetLabel>
      <ChatSheetSegments
        label={gt`What it does without asking`}
        choices={session.runtimeModeChoices.map(({ mode, disabledReason }) => ({
          value: mode,
          label: modeLabels[mode],
          dimmed: disabledReason !== undefined,
        }))}
        value={session.runtimeMode}
        onChange={(mode) => {
          const reason = session.runtimeModeChoices.find(
            (choice) => choice.mode === mode,
          )?.disabledReason;
          if (reason !== undefined) {
            Dialog.alert(modeLabels[mode], reason);
            return;
          }
          void Haptics.selectionAsync();
          session.onUpdateRuntimeMode(mode);
        }}
      />
      <ChatSheetGap />
    </>
  );
}

function ModelSign({ model }: { readonly model: ModelOption }) {
  return (
    <View className="items-center" style={{ width: ND.iconColumn }}>
      <ProviderIcon provider={model.providerDriver} iconUrl={model.providerIconUrl} size={20} />
    </View>
  );
}
