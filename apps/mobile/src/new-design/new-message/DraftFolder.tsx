import { useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { resolveQuickAction } from "@yunoo/client-runtime/state/vcs";
import {
  AuthFilesystemReadScope,
  AuthSourceControlWriteScope,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { botLaunchProjects } from "../../features/bots/bot-page.logic";
import { useNewTaskFlow } from "../../features/threads/new-task-flow-provider";
import { useNewTaskWorkspaceLabels } from "../../features/threads/useNewTaskWorkspaceLabels";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { ChatSheetTitle } from "../chat/ChatSheet";
import { useCloseChatSheet } from "../chat/chatContext";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";
import { useMessageBot } from "./useMessageBot";

/** What a message not sent yet will work with: a bot brings its own model. */
export function DraftRows(props: {
  readonly modelName: string;
  readonly onOpen: (page: "model" | "folder") => void;
}) {
  const gt = useGT();
  const flow = useNewTaskFlow();
  const bot = useMessageBot();
  return (
    <>
      {bot === null ? (
        <NdRow
          icon="robot"
          title={gt`Model`}
          trailing={props.modelName}
          onPress={() => props.onOpen("model")}
        />
      ) : (
        <NdRow
          icon="robot"
          title={gt`Model`}
          trailing={gt({ context: "the model is the one set for this bot" })`The bot's own`}
        />
      )}
      <NdRow
        icon="folder"
        title={gt({ context: "the project, branch and machine a thread works in" })`Folder`}
        trailing={flow.isScratchDraft ? gt`No project` : (flow.selectedProject?.title ?? gt`None`)}
        onPress={() => props.onOpen("folder")}
      />
    </>
  );
}

/** Shown while the checkout the thread starts from is behind its remote. */
function PullRow(props: { readonly environmentId: EnvironmentId; readonly cwd: string }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, cwd } = props;
  const [pulling, setPulling] = useState(false);
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const status = useEnvironmentQuery(vcsEnvironment.status({ environmentId, input: { cwd } })).data;
  const pull = useAtomCommand(vcsEnvironment.pull, { reportFailure: false });
  const action = resolveQuickAction(
    status,
    false,
    status?.isDefaultRef ?? false,
    status?.hasPrimaryRemote ?? false,
    m,
  );
  if (!canWrite || status?.isRepo !== true || action.kind !== "run_pull") return null;
  const run = async () => {
    setPulling(true);
    const result = await pull({ environmentId, input: { cwd } });
    setPulling(false);
    if (AsyncResult.isFailure(result))
      Dialog.alert(
        gt`Could not pull`,
        errorDisplayMessage(Cause.squash(result.cause), m) ?? gt`An error occurred.`,
      );
  };
  return (
    <NdRow
      icon="arrow.down.circle"
      title={action.label}
      {...(pulling ? { trailing: "…" } : { onPress: () => void run() })}
    />
  );
}

/** Where a thread not started yet will work. */
export function DraftFolderPage(props: { readonly onBack: () => void }) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const navigation = useNavigation();
  const flow = useNewTaskFlow();
  const bot = useMessageBot();
  const projects = useProjects();
  const { branchLabel, workspaceLabel } = useNewTaskWorkspaceLabels();
  const [choosing, setChoosing] = useState(false);
  const { selectedProject, workspaceCwd } = flow;
  const canReadFiles = useEnvironmentScope(
    selectedProject?.environmentId ?? null,
    AuthFilesystemReadScope,
  );
  if (selectedProject === null) return null;
  const { environmentId } = selectedProject;

  if (choosing && bot !== null) {
    // A bot works in its own projects only, all of them on its machine.
    const choices = botLaunchProjects({ environmentId, botProjects: bot.bot.projects, projects });
    return (
      <>
        <ChatSheetTitle title={gt`Project`} onBack={() => setChoosing(false)} />
        {choices.map((project) => {
          const selected = project.id === selectedProject.id;
          return (
            <NdRow
              key={project.id}
              icon="folder"
              title={project.title}
              selected={selected}
              trailing={selected ? <NdIcon name="checkmark" size={20} /> : undefined}
              onPress={() => {
                flow.setBot(bot.bot.id, project);
                setChoosing(false);
              }}
            />
          );
        })}
      </>
    );
  }

  const newWorktree = flow.workspaceMode === "worktree";
  const hasGit = flow.isGitRepo || flow.tracksGitRepositories;
  const machine =
    flow.environments.find((environment) => environment.environmentId === environmentId)
      ?.environmentLabel ?? null;
  return (
    <>
      <ChatSheetTitle
        title={gt({ context: "the project, branch and machine a thread works in" })`Folder`}
        onBack={props.onBack}
      />
      <NdRow
        icon="folder"
        title={gt`Project`}
        trailing={flow.isScratchDraft ? gt`No project` : selectedProject.title}
        onPress={() =>
          bot === null ? close(() => navigation.navigate("NewTaskProject", {})) : setChoosing(true)
        }
      />
      {flow.canChooseWorkspace ? (
        <>
          <NdRow
            icon="square.on.square"
            title={workspaceLabel}
            // A bot always works in a copy of its own.
            {...(bot === null && hasGit
              ? {
                  trailing: gt({ context: "verb, picks the other choice" })`Change`,
                  onPress: () => flow.setWorkspaceMode(newWorktree ? "local" : "worktree"),
                }
              : {})}
          />
          {newWorktree && !flow.isGitRepo ? (
            <NdRow
              icon="arrow.triangle.branch"
              title={gt`Each repository starts from its own default branch`}
            />
          ) : (
            <NdRow
              icon="arrow.triangle.branch"
              title={gt`Branch`}
              trailing={branchLabel}
              {...(flow.isGitRepo
                ? { onPress: () => close(() => navigation.navigate("NewTaskBranch")) }
                : {})}
            />
          )}
          {!newWorktree && workspaceCwd !== null ? (
            <PullRow environmentId={environmentId} cwd={workspaceCwd} />
          ) : null}
          {newWorktree && (flow.worktreeRepositoryChoices?.length ?? 0) > 0 ? (
            <NdRow
              icon="folder.badge.plus"
              title={gt`Repositories`}
              trailing={flow.worktreeRepositorySelection.label}
              onPress={() => {
                flow.refreshWorktreeRepositoryChoices();
                close(() => navigation.navigate("NewTaskRepositories"));
              }}
            />
          ) : null}
        </>
      ) : null}
      {machine === null ? null : (
        <NdRow
          icon="server.rack"
          title={gt`Machine`}
          trailing={machine}
          // A bot lives on one machine.
          {...(bot === null
            ? { onPress: () => close(() => navigation.navigate("NewTaskEnvironment")) }
            : {})}
        />
      )}
      {workspaceCwd !== null && canReadFiles ? (
        <NdRow
          icon="doc.text"
          title={gt`Files`}
          onPress={() =>
            close(() =>
              navigation.navigate("NewTaskFiles", {
                environmentId,
                cwd: workspaceCwd,
                projectName: selectedProject.title,
              }),
            )
          }
        />
      ) : null}
    </>
  );
}
