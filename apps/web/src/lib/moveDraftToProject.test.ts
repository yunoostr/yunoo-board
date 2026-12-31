import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@yunoo/client-runtime/environment";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import { BotId, EnvironmentId, ProjectId, ProviderInstanceId } from "@yunoo/contracts";
import { createModelSelection } from "@yunoo/shared/model";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { draftFanoutSelectionsAtom } from "../components/chat/chatViewSend";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPendingWorkspaceDefault } from "./draftWorkspaceDefaults";
import { moveDraftToProject, openProjectDraftFrom } from "./moveDraftToProject";

const destinationWorkspace = vi.hoisted(() => ({
  read: null as Promise<{ envMode?: "local" | "worktree" }> | null,
}));
const voiceInput = vi.hoisted(() => ({ ownerKey: null as string | null }));
vi.mock("../speech/voiceInputSession", () => ({
  hasActiveVoiceInput: (ownerKey: string) => voiceInput.ownerKey === ownerKey,
}));
vi.mock("./retargetDraftWorkspace", () => ({
  retargetDraftWorkspace: () => destinationWorkspace.read ?? Promise.resolve({}),
}));

const environmentId = EnvironmentId.make("environment-local");
const draftId = DraftId.make("draft-1");

function makeProject(name: string): EnvironmentProject {
  return {
    id: ProjectId.make(name),
    environmentId,
    title: name,
    workspaceRoot: `/work/${name}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    scripts: [],
  };
}

const current = makeProject("current");
const added = makeProject("added");
const currentRef = scopeProjectRef(environmentId, current.id);
const addedRef = scopeProjectRef(environmentId, added.id);

beforeEach(() => {
  destinationWorkspace.read = null;
  voiceInput.ownerKey = null;
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  useComposerDraftStore.getState().setProjectDraftThreadId(currentRef, draftId);
});

describe("moveDraftToProject", () => {
  it("moves a draft the user wrote in, leaving no draft behind in its old project", () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(draftId, "Plan the next project");

    expect(moveDraftToProject(draftId, added)).toBe(true);

    expect(store.getDraftSessionByProjectRef(addedRef)?.draftId).toBe(draftId);
    expect(store.getDraftSessionByProjectRef(currentRef)).toBeNull();
    expect(store.getComposerDraft(draftId)?.prompt).toBe("Plan the next project");
  });

  it("keeps the draft's multiple-model selections when the project is on another machine", () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(draftId, "Plan the next project");
    const threadId = store.getDraftSession(draftId)!.threadId;
    const remote = { ...added, environmentId: EnvironmentId.make("environment-remote") };
    const selectionsOn = (id: EnvironmentId) =>
      draftFanoutSelectionsAtom(scopedThreadKey(scopeThreadRef(id, threadId)));
    const selections = ["model-a", "model-b"].map((model) =>
      createModelSelection(ProviderInstanceId.make("codex"), model),
    );
    appAtomRegistry.set(selectionsOn(remote.environmentId), null);
    appAtomRegistry.set(selectionsOn(environmentId), selections);

    moveDraftToProject(draftId, remote);

    expect(store.getDraftSession(draftId)?.environmentId).toBe(remote.environmentId);
    expect(appAtomRegistry.get(selectionsOn(remote.environmentId))).toEqual(selections);
  });

  it("applies the destination's workspace default, which a send waits for", async () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(draftId, "Plan the next project");
    store.setDraftThreadContext(draftId, { envMode: "local" });
    const read = Promise.withResolvers<{ envMode?: "local" | "worktree" }>();
    destinationWorkspace.read = read.promise;

    moveDraftToProject(draftId, added);
    const sendWaits = readPendingWorkspaceDefault(draftId);
    expect(sendWaits).not.toBeNull();

    read.resolve({ envMode: "worktree" });
    await sendWaits;
    expect(store.getDraftSession(draftId)?.envMode).toBe("worktree");
  });

  it("keeps the draft's bot on the same machine only", () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(draftId, "Plan the next project");
    store.setDraftThreadContext(draftId, { botId: BotId.make("ines") });

    moveDraftToProject(draftId, added);
    expect(store.getDraftSession(draftId)?.botId).toBe("ines");

    moveDraftToProject(draftId, {
      ...current,
      environmentId: EnvironmentId.make("environment-remote"),
    });
    expect(store.getDraftSession(draftId)?.botId).toBeUndefined();
  });
});

describe("moveDraftToProject in a bot's tabs", () => {
  it("moves an empty chat too, so that its tab stays the same", () => {
    const store = useComposerDraftStore.getState();
    expect(moveDraftToProject(draftId, added)).toBe(false);
    store.setLogicalProjectDraftThreadId("key", currentRef, draftId, {
      tabsOf: BotId.make("ines"),
    });
    const { threadId } = store.getDraftSession(draftId)!;

    expect(moveDraftToProject(draftId, added)).toBe(true);
    expect(store.getDraftSession(draftId)).toMatchObject({
      threadId,
      projectId: added.id,
      botId: "ines",
      inBotTabs: true,
    });
  });
});

describe("openProjectDraftFrom", () => {
  it("gives the project's own draft the bot, in place of the several models it had", async () => {
    const store = useComposerDraftStore.getState();
    store.setDraftThreadContext(draftId, { botId: BotId.make("ines") });
    const ownDraftId = DraftId.make("draft-added");
    store.setProjectDraftThreadId(addedRef, ownDraftId);
    const { threadId } = store.getDraftSession(ownDraftId)!;
    const selections = draftFanoutSelectionsAtom(
      scopedThreadKey(scopeThreadRef(environmentId, threadId)),
    );
    appAtomRegistry.set(selections, [
      createModelSelection(ProviderInstanceId.make("codex"), "model-a"),
    ]);

    await openProjectDraftFrom(draftId, addedRef, async () => ({ draftId: ownDraftId, threadId }));

    expect(store.getDraftSession(ownDraftId)?.botId).toBe("ines");
    expect(appAtomRegistry.get(selections)).toBeNull();
  });
});
