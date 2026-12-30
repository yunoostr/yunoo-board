import { StackActions, useNavigation } from "@react-navigation/native";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import { isTriagePrompt } from "@yunoo/shared/triagePrompt";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useNewChatProject } from "../../features/bots/useNewChatSelection";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { isSameRepository } from "../../features/threads/new-task-project-selection";
import { uuidv4 } from "../../lib/uuid";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { composerDraftPlaceWithoutBot } from "../../state/composer-draft-place";
import {
  createNewTaskDraft,
  getComposerDraftSnapshot,
  giveNewTaskDraftToBot,
  openNewMessageDraft,
} from "../../state/use-composer-drafts";
import { messageBotProject } from "./new-message.logic";

/**
 * Opens the "New message" page with this bot chosen, on what was left there if anything was.
 * `over` keeps the page it is opened from underneath, as the bot's own page wants.
 */
export function useWriteToBot(entry: DirectoryBot, over: boolean): () => void {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const { project: usual, projects } = useNewChatProject(null);
  const { environmentId, bot } = entry;
  const open = async (first: EnvironmentProject) => {
    const draftId = await botDraft(entry, projects, usual ?? first);
    const params = { draft: { requestId: uuidv4(), draftId } };
    if (over) navigation.dispatch(StackActions.push("Thread", params));
    else selectDetail({ name: "Thread", params });
  };
  return () => {
    const first = messageBotProject({ environmentId, bot }, projects, usual);
    if (first === null) {
      const machine = entry.environmentLabel;
      Dialog.alert(
        bot.name,
        gt`${{ name: bot.name }} has no project to work in on ${{ machine }}.`,
      );
      return;
    }
    void open(first);
  };
}

/** The draft of the page, given to the bot as a tap on its face there does. */
async function botDraft(
  { environmentId, bot }: DirectoryBot,
  projects: ReadonlyArray<EnvironmentProject>,
  start: EnvironmentProject,
): Promise<string> {
  const from = { environmentId: start.environmentId, projectId: start.id };
  let draftId = await openNewMessageDraft(from);
  // A problem report stays where it was prepared: its guide exists only on that machine.
  if (isTriagePrompt(getComposerDraftSnapshot(draftId).text)) draftId = createNewTaskDraft(from);
  const draft = getComposerDraftSnapshot(draftId);
  // Already this bot's: the project chosen for it stays.
  if (draft.project?.botId === bot.id && draft.project.environmentId === environmentId) {
    return draftId;
  }
  const place = composerDraftPlaceWithoutBot(draft);
  const current =
    projects.find(
      ({ environmentId: machine, id }) =>
        machine === place?.environmentId && id === place.projectId,
    ) ?? null;
  const project = messageBotProject({ environmentId, bot }, projects, current);
  if (project !== null) {
    giveNewTaskDraftToBot(
      draftId,
      bot.id,
      { environmentId, projectId: project.id },
      { keepPullRequestWorkspace: isSameRepository(project, current) },
    );
  }
  return draftId;
}
