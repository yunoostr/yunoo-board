import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ScopedThreadRef,
  type ServerSettings,
  type ThreadWorkingCopies,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { scopedThreadKey, scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { WorkingCopiesOutcome } from "@yunoo/client-runtime/state/thread-deletion";
import { useDiffPanelStore } from "../diffPanelStore";
import { browserMiniPlayerSource, usePreviewMiniPlayerStore } from "../previewMiniPlayerStore";
import { useRightPanelStore } from "../rightPanelStore";
import {
  readThreadDetailsExpanded,
  removeThreadDetailsExpanded,
  setThreadDetailsExpanded,
} from "../threadDetailsExpandedStore";

const state = vi.hoisted(() => ({
  serverConfig: {
    shellThreadFamilies: false,
    environment: { capabilities: { threadWorkingCopies: true } },
  } as {
    shellThreadFamilies: boolean;
    environment: { capabilities: { threadWorkingCopies: boolean } };
    settings?: ServerSettings;
  },
  confirmThreadDelete: true,
  /** Null: the machine fails to answer. */
  workingCopies: null as ThreadWorkingCopies["copies"] | null,
  familyLookupFails: false,
  scopes: new Map<string, Set<string>>(),
  threads: [] as {
    environmentId: EnvironmentId;
    id: ThreadId;
    projectId: ProjectId;
    title: string;
    worktreePath: string | null;
    lineage: {
      parentThreadId: ThreadId | null;
      relationshipToParent: "fork" | "subagent" | null;
      rootThreadId: ThreadId;
      sideChat?: boolean;
    };
    session: { status: "ready" | "stopped" } | null;
    latestTurn: null;
  }[],
  familyThreads: [] as {
    id: ThreadId;
    lineage: {
      parentThreadId: ThreadId | null;
      relationshipToParent?: "fork" | "subagent" | null;
      sideChat?: boolean;
    };
  }[],
  requests: [] as {
    action: string;
    environmentId: string;
    input: { threadId?: string; threadIds?: ReadonlyArray<string> };
  }[],
  localEffects: [] as string[],
  confirm:
    vi.fn<
      (
        message: string,
        options?: { variant?: string; body?: { props: NoticeProps } },
      ) => Promise<boolean>
    >(),
  toasts: [] as string[],
  afterRequest: undefined as ((action: string) => void) | undefined,
}));
interface NoticeProps {
  readonly outcome: Promise<WorkingCopiesOutcome>;
  readonly several: boolean;
  readonly expected: boolean;
  readonly onDeleteCopiesChange: (deleteCopies: boolean) => void;
}

vi.mock("react", () => ({
  createElement: (_type: unknown, props: NoticeProps) => ({ props }),
  useCallback: (callback: unknown) => callback,
  useMemo: (factory: () => unknown) => factory(),
  useRef: (current: unknown) => ({ current }),
}));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({
    state: { location: { href: "/" }, matches: [] },
    history: { subscribe: () => () => {} },
    navigate: async () => {},
  }),
}));
vi.mock("../state/session", () => ({
  environmentSession: { sessionStateAtom: "session" },
  readEnvironmentScope: (environmentId: string, scope: string) =>
    state.scopes.get(environmentId)?.has(scope) === true,
  readEnvironmentScopeDenied: (environmentId: string, scope: string) =>
    state.scopes.get(environmentId)?.has(scope) !== true,
}));
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand:
    (action: string) =>
    async (request: { environmentId: string; input: { threadId?: string } }) => {
      state.requests.push({ action, ...request });
      if (action === "threadWorkingCopies")
        return state.workingCopies === null
          ? AsyncResult.failure(Cause.fail(new Error("The machine did not answer")))
          : AsyncResult.success({ copies: state.workingCopies });
      const scope =
        action === "deleteWorkingCopies"
          ? AuthSourceControlWriteScope
          : AuthOrchestrationOperateScope;
      if (!state.scopes.get(request.environmentId)?.has(scope)) {
        return AsyncResult.failure(Cause.fail(new Error("Server denied the request")));
      }
      state.afterRequest?.(action);
      return AsyncResult.success(undefined);
    },
}));
vi.mock("../state/use-atom-query-runner", () => ({
  useAtomQueryRunner: () => async () =>
    state.familyLookupFails
      ? AsyncResult.failure(Cause.fail(new Error("Family lookup failed")))
      : AsyncResult.success({ threads: state.familyThreads }),
}));
vi.mock("../state/orchestration", () => ({
  orchestrationEnvironment: {
    threadFamily: "threadFamily",
  },
}));
vi.mock("../state/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/server")>();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    serverEnvironment: {
      threadWorkingCopies: "threadWorkingCopies",
      deleteWorkingCopies: "deleteWorkingCopies",
    },
    environmentServerConfigsAtom: Atom.make(new Map([["secondary", state.serverConfig]])),
  };
});
vi.mock("../state/threads", () => ({
  threadEnvironment: Object.fromEntries(
    [
      "archive",
      "unarchive",
      "delete",
      "settle",
      "unsettle",
      "pin",
      "unpin",
      "reorderPin",
      "snooze",
      "unsnooze",
      "stopSession",
    ].map((action) => [action, action]),
  ),
}));
vi.mock("../confirmDialog", () => ({ requestConfirmDialog: state.confirm }));
vi.mock("../components/ThreadWorkingCopiesNotice", () => ({ ThreadWorkingCopiesNotice: null }));
vi.mock("../state/entities", () => ({
  readEnvironmentServerConfigLoaded: () => true,
  readThreadShell: (ref: ScopedThreadRef) =>
    state.threads.find(
      (thread) => thread.environmentId === ref.environmentId && thread.id === ref.threadId,
    ) ?? null,
  readThreadShells: () => state.threads,
  readEnvironmentThreadRefs: (environmentId: EnvironmentId) =>
    state.threads
      .filter((thread) => thread.environmentId === environmentId)
      .map((thread) => ({ environmentId, threadId: thread.id })),
  readProject: () => ({ workspaceRoot: "/project" }),
  readDelegatedUnderParent: () => new Set(),
}));
vi.mock("../components/Sidebar.logic", () => ({
  getFallbackThreadIdAfterDelete: () => null,
  pinOrderKeyBetween: () => "a",
}));
vi.mock("../composerDraftStore", () => ({
  useComposerDraftStore: (select: (store: unknown) => unknown) =>
    select({
      clearDraftThread: (ref: ScopedThreadRef) =>
        state.localEffects.push(`clear-draft:${ref.threadId}`),
      clearProjectDraftThreadById: () => state.localEffects.push("clear-project-draft"),
    }),
}));
vi.mock("../terminalUiStateStore", () => ({
  useTerminalUiStateStore: (select: (store: unknown) => unknown) =>
    select({
      clearTerminalUiState: () => state.localEffects.push("clear-terminal-ui"),
    }),
}));
vi.mock("../uiStateStore", () => ({
  useUiStateStore: (select: (store: unknown) => unknown) =>
    select({
      markThreadVisited: () => state.localEffects.push("mark-visited"),
    }),
}));
vi.mock("../lib/archivedThreadsState", () => ({
  refreshArchivedThreadsForEnvironment: () => state.localEffects.push("refresh-archive"),
}));
vi.mock("../lib/composerDraftUploads", () => ({
  releaseComposerDraftUploads: (ref: ScopedThreadRef) =>
    state.localEffects.push(`release-uploads:${ref.threadId}`),
}));
vi.mock("../localApi", () => ({ readLocalApi: () => undefined }));
vi.mock("../threadRoutes", () => ({
  resolveThreadRouteRef: () => null,
  buildThreadRouteParams: (ref: ScopedThreadRef) => ref,
}));
vi.mock("../components/ui/toast", () => ({
  stackedThreadToast: (toast: unknown) => toast,
  toastManager: {
    add: (toast: { title?: string }) => {
      if (toast.title) state.toasts.push(toast.title);
    },
  },
}));
vi.mock("./useHandleNewThread", () => ({ useNewThreadHandler: () => async () => {} }));
vi.mock("./useSettings", () => ({
  useClientSettings: (select: (settings: unknown) => unknown) =>
    select({
      sidebarThreadSortOrder: "createdAt",
      confirmThreadDelete: state.confirmThreadDelete,
      confirmThreadUnpin: true,
    }),
}));

import { useThreadActions } from "./useThreadActions";

function seedThreadPanelState(ref: ScopedThreadRef) {
  useRightPanelStore.getState().show(ref);
  useDiffPanelStore.getState().selectGitScope(ref, "branch");
  usePreviewMiniPlayerStore.getState().open(ref, browserMiniPlayerSource("tab"));
  setThreadDetailsExpanded(ref, "pullRequests", true);
}

function threadPanelStatePresence(ref: ScopedThreadRef) {
  const key = scopedThreadKey(ref);
  return {
    rightPanel: key in useRightPanelStore.getState().byThreadKey,
    diffPanel: key in useDiffPanelStore.getState().byThreadKey,
    miniPlayer: key in usePreviewMiniPlayerStore.getState().byThreadKey,
    threadDetailsExpanded: readThreadDetailsExpanded(ref, "pullRequests"),
  };
}
const panelStateKept = {
  rightPanel: true,
  diffPanel: true,
  miniPlayer: true,
  threadDetailsExpanded: true,
};
const panelStateCleared = {
  rightPanel: false,
  diffPanel: false,
  miniPlayer: false,
  threadDetailsExpanded: false,
};

const primary = EnvironmentId.make("primary");
const secondary = EnvironmentId.make("secondary");
const target = { environmentId: secondary, threadId: ThreadId.make("thread") };
type ThreadActions = ReturnType<typeof useThreadActions>;
const operations = [
  {
    name: "archive",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.archiveThread(ref),
  },
  {
    name: "unarchive",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.unarchiveThread(ref),
  },
  {
    name: "settle",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.settleThread(ref),
  },
  {
    name: "unsettle",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.unsettleThread(ref),
  },
  {
    name: "snooze",
    run: (actions: ThreadActions, ref: ScopedThreadRef) =>
      actions.snoozeThread(ref, "2099-01-01T00:00:00Z"),
  },
  {
    name: "unsnooze",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.unsnoozeThread(ref),
  },
  { name: "pin", run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.pinThread(ref) },
  {
    name: "unpin",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.unpinThread(ref),
  },
  {
    name: "reorderPin",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.reorderPinnedThread(ref, "b"),
  },
] as const;

beforeEach(() => {
  state.serverConfig.shellThreadFamilies = false;
  state.familyLookupFails = false;
  state.familyThreads = [];
  state.serverConfig.environment.capabilities.threadWorkingCopies = true;
  delete state.serverConfig.settings;
  state.confirmThreadDelete = true;
  state.workingCopies = [];
  state.scopes = new Map([
    [primary, new Set([AuthOrchestrationOperateScope])],
    [secondary, new Set<string>()],
  ]);
  state.threads = [
    {
      environmentId: secondary,
      id: target.threadId,
      projectId: ProjectId.make("project"),
      title: "Thread",
      worktreePath: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: target.threadId },
      session: null,
      latestTurn: null,
    },
  ];
  state.requests = [];
  state.localEffects = [];
  state.confirm.mockReset().mockResolvedValue(true);
  state.toasts = [];
  state.afterRequest = undefined;
  useRightPanelStore.setState(useRightPanelStore.getInitialState(), true);
  useDiffPanelStore.setState(useDiffPanelStore.getInitialState(), true);
  usePreviewMiniPlayerStore.setState(usePreviewMiniPlayerStore.getInitialState(), true);
  removeThreadDetailsExpanded(target);
  removeThreadDetailsExpanded(scopeThreadRef(secondary, ThreadId.make("side-chat")));
});

describe("thread action permissions", () => {
  it.each(operations)("$name requires the target environment's grant", async ({ run }) => {
    const result = await run(useThreadActions(), target);
    expect(result._tag).toBe("Failure");
    expect(state.requests).toEqual([]);
    expect(state.localEffects).toEqual([]);
  });

  it.each(operations)(
    "$name works after the target gains only task permission",
    async ({ name, run }) => {
      const actions = useThreadActions();
      state.scopes.get(primary)!.clear();
      state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
      expect((await run(actions, target))._tag).toBe("Success");
      expect(state.requests).toEqual([
        expect.objectContaining({ action: name, environmentId: secondary }),
      ]);
    },
  );

  it("names an archived thread in its delete confirmation and preserves it on cancel", async () => {
    state.threads = [];
    state.serverConfig.settings = DEFAULT_SERVER_SETTINGS;
    state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
    state.confirm.mockResolvedValue(false);
    await useThreadActions().confirmAndDeleteThread(target, {
      title: "Archived release notes",
      projectId: ProjectId.make("project"),
      worktreePath: "/worktrees/thread",
    });
    expect(state.confirm).toHaveBeenCalledWith(
      expect.stringContaining('Delete thread "Archived release notes"?'),
      expect.objectContaining({ variant: "destructive" }),
    );
    expect(state.confirm.mock.calls[0]![1]!.body!.props.expected).toBe(true);
    expect(state.requests.map(({ action }) => action)).toEqual(["threadWorkingCopies"]);
  });

  it("deletes an archived thread only with its own environment's grant", async () => {
    state.serverConfig.shellThreadFamilies = true;
    state.familyThreads = [
      {
        id: ThreadId.make("side-chat"),
        lineage: { parentThreadId: target.threadId, sideChat: true },
      },
      { id: ThreadId.make("fork"), lineage: { parentThreadId: target.threadId } },
      {
        id: ThreadId.make("other-side-chat"),
        lineage: { parentThreadId: ThreadId.make("other-parent"), sideChat: true },
      },
    ];
    state.threads = [];
    const sideChatRef = scopeThreadRef(secondary, ThreadId.make("side-chat"));
    seedThreadPanelState(target);
    setThreadDetailsExpanded(sideChatRef, "pullRequests", true);
    const actions = useThreadActions();
    await actions.deleteThread(target);
    expect(state.requests).toEqual([]);
    expect(threadPanelStatePresence(target)).toEqual(panelStateKept);
    expect(readThreadDetailsExpanded(sideChatRef, "pullRequests")).toBe(true);
    state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
    expect((await actions.deleteThread(target))._tag).toBe("Success");
    expect(state.requests).toEqual([
      expect.objectContaining({ action: "delete", environmentId: secondary }),
    ]);
    expect(threadPanelStatePresence(target)).toEqual(panelStateCleared);
    expect(readThreadDetailsExpanded(sideChatRef, "pullRequests")).toBe(false);
    expect(state.localEffects).toEqual([
      "release-uploads:thread",
      "clear-draft:thread",
      "release-uploads:side-chat",
      "clear-draft:side-chat",
      "refresh-archive",
      "clear-terminal-ui",
    ]);
    expect(state.localEffects).not.toContain("clear-draft:fork");
    expect(state.localEffects).not.toContain("clear-draft:other-side-chat");

    // The family read only finds drafts to clear; it never blocks the delete.
    state.familyLookupFails = true;
    state.requests = [];
    state.localEffects = [];
    expect((await actions.deleteThread(target))._tag).toBe("Success");
    expect(state.requests).toEqual([
      expect.objectContaining({ action: "delete", environmentId: secondary }),
    ]);
    expect(state.localEffects).toContain("clear-draft:thread");
  });

  describe("the working copy of a deleted thread", () => {
    type Copy = ThreadWorkingCopies["copies"][number];
    const copy = (over: Partial<Copy> = {}): Copy => ({
      threadIds: [target.threadId],
      path: "/worktrees/thread",
      automatic: false,
      kept: null,
      ...over,
    });
    const deletesCopies = (worktreeOnDelete: boolean): ServerSettings => ({
      ...DEFAULT_SERVER_SETTINGS,
      storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeOnDelete },
    });
    const actionsAsked = () => state.requests.map(({ action }) => action);
    /** Answers like a person who reads the outcome, then ticks the box when it is there. */
    const answer = ({ confirmed: reply, tick }: { confirmed: boolean; tick: boolean }) => {
      const seen: { outcome?: WorkingCopiesOutcome } = {};
      state.confirm.mockImplementation(async (_message, options) => {
        const props = options!.body!.props;
        seen.outcome = await props.outcome;
        if (tick && seen.outcome.optional > 0) props.onDeleteCopiesChange(true);
        return reply;
      });
      return seen;
    };

    beforeEach(() => {
      state.scopes
        .get(secondary)!
        .add(AuthOrchestrationOperateScope)
        .add(AuthSourceControlWriteScope);
      state.threads[0]!.worktreePath = "/worktrees/thread";
      state.serverConfig.settings = deletesCopies(false);
    });

    it("goes too when the person asks for it, after the thread and never by force", async () => {
      const subagent = ThreadId.make("subagent");
      state.workingCopies = [copy({ threadIds: [target.threadId, subagent] })];
      const seen = answer({ confirmed: true, tick: true });
      expect((await useThreadActions().confirmAndDeleteThread(target))._tag).toBe("Success");
      expect(seen.outcome).toMatchObject({ goes: 0, optional: 1, stays: [] });
      expect(state.confirm).toHaveBeenCalledOnce();
      expect(actionsAsked()).toEqual([
        "threadWorkingCopies",
        "stopSession",
        "delete",
        "deleteWorkingCopies",
      ]);
      expect(state.requests.at(-1)!.input).toEqual({ threadIds: [target.threadId, subagent] });
    });

    it.each([
      ["the box stays empty", copy(), { goes: 0, optional: 1, stays: [] }],
      [
        "the machine deletes it by itself",
        copy({ automatic: true }),
        { goes: 1, optional: 0, stays: [] },
      ],
      [
        "it holds unsent work",
        copy({ kept: "unsent-work" }),
        { goes: 0, optional: 0, stays: [{ reason: "unsent-work", count: 1 }] },
      ],
    ] as const)("is not asked for when %s", async (_case, workingCopy, outcome) => {
      state.workingCopies = [workingCopy];
      const seen = answer({ confirmed: true, tick: workingCopy.kept !== null });
      await useThreadActions().confirmAndDeleteThread(target);
      expect(seen.outcome).toMatchObject(outcome);
      expect(actionsAsked()).toEqual(["threadWorkingCopies", "stopSession", "delete"]);
    });

    it("stays with its thread when the person cancels", async () => {
      state.workingCopies = [copy()];
      answer({ confirmed: false, tick: true });
      expect((await useThreadActions().confirmAndDeleteThread(target))._tag).toBe("Success");
      expect(actionsAsked()).toEqual(["threadWorkingCopies"]);
      expect(state.localEffects).toEqual([]);
    });

    it("stays when the thread could not be deleted", async () => {
      state.workingCopies = [copy()];
      state.confirm.mockImplementation(async (_message, options) => {
        await options!.body!.props.outcome;
        options!.body!.props.onDeleteCopiesChange(true);
        state.scopes.get(secondary)!.delete(AuthOrchestrationOperateScope);
        return true;
      });
      expect((await useThreadActions().confirmAndDeleteThread(target))._tag).toBe("Failure");
      expect(actionsAsked()).not.toContain("deleteWorkingCopies");
    });

    it.each([
      ["may not delete it", "not-allowed"],
      ["gets no answer", "unchecked"],
    ] as const)("is not offered by a connection that %s", async (_case, reason) => {
      state.workingCopies = reason === "unchecked" ? null : [copy()];
      if (reason === "not-allowed")
        state.scopes.get(secondary)!.delete(AuthSourceControlWriteScope);
      const seen = answer({ confirmed: true, tick: true });
      await useThreadActions().confirmAndDeleteThread(target);
      expect(seen.outcome).toMatchObject({ optional: 0, stays: [{ reason, count: 1 }] });
      expect(actionsAsked()).not.toContain("deleteWorkingCopies");
    });

    it("may go when a machine that deletes copies by itself gives no answer", async () => {
      state.serverConfig.settings = deletesCopies(true);
      state.workingCopies = null;
      const seen = answer({ confirmed: true, tick: true });
      await useThreadActions().confirmAndDeleteThread(target);
      expect(seen.outcome).toMatchObject({ undecided: 1, optional: 0, stays: [] });
    });

    it("is not mentioned by a server that cannot say", async () => {
      state.serverConfig.environment.capabilities.threadWorkingCopies = false;
      await useThreadActions().confirmAndDeleteThread(target);
      expect(state.confirm).toHaveBeenCalledWith(expect.any(String), { variant: "destructive" });
      expect(actionsAsked()).toEqual(["stopSession", "delete"]);
    });

    it("says when its deletion could not be asked for", async () => {
      state.workingCopies = [copy()];
      answer({ confirmed: true, tick: true });
      state.afterRequest = (action) => {
        if (action === "delete") state.scopes.get(secondary)!.delete(AuthSourceControlWriteScope);
      };
      expect((await useThreadActions().confirmAndDeleteThread(target))._tag).toBe("Success");
      expect(state.toasts).toEqual(["Working copies may remain"]);
    });

    it.each([
      ["asks when it could go", false, copy(), 1],
      ["asks nothing when it goes anyway", true, copy({ automatic: true }), 0],
      ["asks nothing when it stays anyway", false, copy({ kept: "unsent-work" }), 0],
    ] as const)("with confirmations off, %s", async (_case, automatic, workingCopy, asked) => {
      state.confirmThreadDelete = false;
      state.serverConfig.settings = deletesCopies(automatic);
      state.workingCopies = [workingCopy];
      answer({ confirmed: true, tick: true });
      await useThreadActions().confirmAndDeleteThread(target);
      expect(state.confirm).toHaveBeenCalledTimes(asked);
      expect(actionsAsked()).toContain("delete");
      expect(actionsAsked().includes("deleteWorkingCopies")).toBe(asked === 1);
    });

    it("counts the copies of several threads in one question", async () => {
      state.workingCopies = [
        copy(),
        copy({ threadIds: [ThreadId.make("b")] }),
        copy({ threadIds: [ThreadId.make("c")], automatic: true }),
        copy({ threadIds: [ThreadId.make("d")], kept: "unsent-work" }),
        copy({ threadIds: [ThreadId.make("e")], kept: "unsent-work" }),
        copy({ threadIds: [ThreadId.make("f")], kept: "shared" }),
      ];
      const seen = answer({ confirmed: true, tick: true });
      const offers = await useThreadActions().confirmThreadDeletion(
        ["thread", "b", "c", "d", "e", "f"].map((id) => ({
          ref: scopeThreadRef(secondary, ThreadId.make(id)),
          projectId: ProjectId.make("project"),
          worktreePath: `/worktrees/${id}`,
        })),
        { title: "Delete 6 threads?", detail: "" },
      );
      expect(state.confirm).toHaveBeenCalledOnce();
      expect(seen.outcome).toMatchObject({
        goes: 1,
        optional: 2,
        stays: [
          { reason: "unsent-work", count: 2 },
          { reason: "shared", count: 1 },
        ],
      });
      expect(offers).toEqual([
        { environmentId: secondary, threadIds: [target.threadId, ThreadId.make("b")] },
      ]);
      expect(actionsAsked()).toEqual(["threadWorkingCopies"]);
    });
  });

  it("deletes a thread's side chats' drafts with it", async () => {
    const sideChatId = ThreadId.make("side-chat");
    state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
    state.threads.push({
      ...state.threads[0]!,
      id: sideChatId,
      lineage: {
        parentThreadId: target.threadId,
        relationshipToParent: "fork",
        rootThreadId: target.threadId,
        sideChat: true,
      },
    });
    const sideChatRef = scopeThreadRef(secondary, sideChatId);
    setThreadDetailsExpanded(sideChatRef, "issues", true);
    seedThreadPanelState(target);
    expect((await useThreadActions().deleteThread(target))._tag).toBe("Success");
    expect(readThreadDetailsExpanded(sideChatRef, "issues")).toBe(false);
    expect(threadPanelStatePresence(target)).toEqual(panelStateCleared);
  });
});
