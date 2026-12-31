import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@yunoo/client-runtime/environment";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@yunoo/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import type { ScopedProjectRef } from "@yunoo/contracts";

import { draftFanoutSelectionsAtom } from "../components/chat/chatViewSend";
import { carryFanoutSelections } from "../components/chat/useDraftEnvironmentRouting";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  type DraftId,
  type DraftSessionState,
  useComposerDraftStore,
} from "../composerDraftStore";
import type { NewThreadHandler } from "../hooks/useHandleNewThread";
import { getClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { hasActiveVoiceInput } from "../speech/voiceInputSession";
import { trackPendingWorkspaceDefault } from "./draftWorkspaceDefaults";
import { retargetDraftWorkspace } from "./retargetDraftWorkspace";
import { seedDraftModelSelection } from "./seedDraftModelSelection";

/** Gives `draftId` the bot of the draft it follows. Bots are the machine's own, so another one drops it. */
function keepBot(from: Pick<DraftSessionState, "botId" | "environmentId">, draftId: DraftId) {
  const store = useComposerDraftStore.getState();
  const draft = store.getDraftSession(draftId);
  if (from.botId === undefined || draft?.environmentId !== from.environmentId) return;
  store.setDraftThreadContext(draftId, { botId: from.botId });
  // A bot runs on its own model.
  appAtomRegistry.set(
    draftFanoutSelectionsAtom(scopedThreadKey(scopeThreadRef(draft.environmentId, draft.threadId))),
    null,
  );
}

/** Opens the project's own draft in place of `draftId`, which has no content, with its group and bot. */
export async function openProjectDraftFrom(
  draftId: DraftId | null,
  projectRef: ScopedProjectRef,
  openDraft: NewThreadHandler,
): Promise<void> {
  const from = draftId === null ? null : useComposerDraftStore.getState().getDraftSession(draftId);
  const opened = await (from?.group
    ? openDraft(projectRef, { group: from.group })
    : openDraft(projectRef));
  if (from && opened) keepBot(from, opened.draftId);
}

/**
 * Moves an unsent draft with content or active dictation to `project`, or any chat in a bot's tabs:
 * its tab stays the same. For another empty draft with no active dictation, the caller should open
 * the project's own draft to avoid replacing it and stranding browser tabs on it.
 */
export function moveDraftToProject(draftId: DraftId, project: EnvironmentProject): boolean {
  const store = useComposerDraftStore.getState();
  const session = store.getDraftSession(draftId);
  if (
    session === null ||
    session.promotedTo != null ||
    (!session.inBotTabs &&
      !composerDraftHasUserContent(store.getComposerDraft(draftId)) &&
      !hasActiveVoiceInput(composerTargetKey(draftId)))
  ) {
    return false;
  }
  const projectRef = scopeProjectRef(project.environmentId, project.id);
  carryFanoutSelections(session, project.environmentId);
  store.setLogicalProjectDraftThreadId(
    deriveLogicalProjectKeyFromSettings(
      project,
      selectProjectGroupingSettings(getClientSettings()),
    ),
    projectRef,
    draftId,
  );
  keepBot(session, draftId);
  if (session.environmentId !== project.environmentId || session.projectId !== project.id) {
    const current = { envMode: session.envMode, startFromOrigin: session.startFromOrigin };
    // A send waits on this; a read stuck on a reconnecting machine falls back to no project file.
    trackPendingWorkspaceDefault(
      draftId,
      projectRef,
      current,
      retargetDraftWorkspace(session, projectRef, AbortSignal.timeout(5_000)).then((workspace) => ({
        ...current,
        ...workspace,
      })),
    );
  }
  seedDraftModelSelection(draftId, projectRef);
  return true;
}
