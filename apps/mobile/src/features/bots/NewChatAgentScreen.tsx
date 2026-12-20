import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import { useNewChatSelection } from "./useNewChatSelection";

export type NewChatAgentParams = {
  /** The route key of the "New chat" sheet whose agent this picks. */
  readonly chatKey: string;
};

/** The agent picker of the "New chat" sheet: the thread settings sheet, over that sheet's choices. */
export function NewChatAgentScreen({ route }: StaticScreenProps<NewChatAgentParams>) {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const { project, agent, pickAgent } = useNewChatSelection(route.params.chatKey);
  const { selectedModel, option, providerGroups, runtimeMode } = agent;

  return (
    <ThreadSettingsPickerScreen
      environmentId={project?.environmentId ?? null}
      projectId={project?.id ?? null}
      cwd={project?.workspaceRoot || null}
      {...(selectedModel ? { providerInstanceId: selectedModel.instanceId } : {})}
      providerGroups={providerGroups}
      selectedModel={selectedModel}
      prompt=""
      onPromptChange={() => {}}
      onSelectModel={(chosen) => {
        const selection = withRememberedModelOptions(chosen.selection);
        rememberModelOptions(selection.instanceId, selection.model, selection.options ?? []);
        pickAgent({ modelSelection: selection });
      }}
      restoreSelection={withRememberedModelOptions}
      optionDescriptors={resolveProviderOptionDescriptors({
        capabilities: option?.capabilities,
        selections: selectedModel?.options,
      })}
      onUpdateOptionSelections={(options) => {
        if (!selectedModel) return;
        rememberModelOptions(selectedModel.instanceId, selectedModel.model, options ?? []);
        pickAgent({
          modelSelection: options
            ? { ...selectedModel, options }
            : { instanceId: selectedModel.instanceId, model: selectedModel.model },
        });
      }}
      runtimeMode={runtimeMode}
      onUpdateRuntimeMode={(mode) => pickAgent({ runtimeMode: mode })}
      onClose={() => navigation.goBack()}
    />
  );
}
