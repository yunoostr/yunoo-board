import {
  DEMO_CAPABILITIES,
  DEMO_SESSION_STATE,
  demoAnswers,
} from "@yunoo/client-runtime/connection";
import {
  type AuthEnvironmentScope,
  ORCHESTRATION_V2_WS_METHODS,
  type ServerConfig,
  sessionGrantsScope,
  WS_METHODS,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type Declaration, labelOf, readScreenGraph } from "./demoScreens.test-support";
import { HIDDEN_IN_DEMO } from "./state/demo.logic";

type Capability = keyof ServerConfig["environment"]["capabilities"];

/**
 * What the walk does not enter: `file:declaration`, a whole `file`, or one line as a failure prints
 * it. Only for what the demo really is kept out of: a page with nothing to show goes in
 * `HIDDEN_IN_DEMO`, and a request in `DEMO_METHODS`.
 */
const OUT_OF_THE_DEMO: ReadonlyArray<{
  readonly because: string;
  /** Shown only by an environment with this capability, which the demo lacks. */
  readonly capability?: Capability;
  /** Shown only to a connection with this right, which the demo does not grant. */
  readonly scope?: AuthEnvironmentScope;
  readonly out: ReadonlyArray<string>;
}> = [
  {
    because: "they list pages and open none",
    out: [
      "Stack:RootStack",
      "android-workspace-tabs:WORKSPACE_ROUTES",
      "demo.logic:HIDDEN_IN_DEMO",
      "frame-routes:LIST_ROUTES",
      "settings-page-targets:SETTINGS_PAGE_TARGETS",
      "workspace-overlay-routes:LISTED_OVERLAY_ROUTES",
    ],
  },
  {
    because: "whoever opens them asks first what to hide",
    out: [
      "GitOverviewSheet",
      "HardwareKeyboardCommandProvider:THREAD_PAGE_COMMANDS",
      "ThreadFiles: HardwareKeyboardCommandProvider:HardwareKeyboardCommandProvider",
      "ThreadReview: HardwareKeyboardCommandProvider:HardwareKeyboardCommandProvider",
      "ThreadTerminal: HardwareKeyboardCommandProvider:HardwareKeyboardCommandProvider",
      "NewTaskRouteScreen:NewTaskHeader",
      "ThreadGitControls:useThreadGitControlModel",
      "assets:serverFaviconUrlAtom",
      "composer-attachment-uploads",
    ],
  },
  {
    because: "issues",
    capability: "issues",
    out: ["IssueRouteScreen", "IssuesScreen", "issueTrackers", "issues"],
  },
  {
    because: "linked machines",
    capability: "peerLinks",
    out: [
      "HandoffRequestCard",
      "LinkRequestCard",
      "LinkSeveralEnvironments",
      "LinkedThreadSheet",
      "ThreadHandoffCard",
      "ThreadHandoffSheet",
      "peerLinks",
    ],
  },
  {
    because: "moving a thread to another folder",
    capability: "threadWorkspaceMoves",
    out: ["ThreadWorkspaceSheet"],
  },
  {
    because: "a thread made into a project",
    capability: "threadProjectFromScratch",
    out: ["turnThreadIntoProject"],
  },
  {
    because: "output read while a command runs",
    capability: "commandOutputStreaming",
    out: ["thread-command-output"],
  },
  {
    because: "the browser of a machine",
    capability: "serverBrowser",
    out: ["preview:previewEnvironment", "useBrowserTabCommands"],
  },
  {
    because: "the theme of a page an agent shows",
    capability: "htmlPreviewTheme",
    out: ["ThreadDetailScreen:ThreadViewEffects"],
  },
  {
    because: "answering for a bot",
    capability: "botAnswerInPlace",
    out: ["useAnswerInPlace"],
  },
  {
    because: "the history of a workflow",
    capability: "workflowHistory",
    out: ["CodeWorkflowScreen:History"],
  },
  {
    because: "reporting a problem",
    capability: "triage",
    out: ["usePrepareTriage", "useStartTriage"],
  },
  {
    because: "switches of a machine",
    capability: "fastWorktreeCheckout",
    out: ["ThreadSettingsSections:MachineBetaSection"],
  },
  {
    because: "terminals",
    scope: "terminal:read",
    out: [
      "ThreadTerminal: ThreadRouteScreen:ThreadRouteContent",
      "use-terminal-session:useKnownTerminalSessions",
    ],
  },
  {
    because: "files of the project",
    scope: "filesystem:read",
    out: [
      "ThreadFile: ThreadRouteScreen:ThreadRouteContent",
      "ThreadFilesRouteScreen",
      "projects:projectEnvironment.fileMetadata",
      "projects:projectEnvironment.readFile",
      "projects:projectEnvironment.searchEntries",
      "thread-file-navigator-pane",
    ],
  },
  {
    because: "usage",
    scope: "diagnostics:read",
    out: ["UsageLimitsSection:ResetCredits"],
  },
  {
    because: "they read a permission the demo refuses, apart from the command",
    out: [
      "AutomationPublishAgain",
      "AutomationRunNow",
      "BotWaitPanel:SilentActions",
      "CodeWorkflowRows:useStoppedFiles",
      "PullRequestDiscussionScreen:Discussion",
      "PullRequestEditScreen",
      "PullRequestLabelsScreen",
      "PullRequestReactions",
      "PullRequestReviewersScreen",
      "PullRequestRouteScreen:PullRequestTabs",
      "SpaceFormScreen",
      "edit-bot",
      "spaces:repairSpacesAtom",
      "usePullRequestDescription",
      "usePullRequestMaintainerEdits",
      "usePullRequestReviewForm",
      "useSaveBotLayout",
      "useSpaceActions",
    ],
  },
  {
    because: "the folder of the demo is no Git repository, so no Git action is offered",
    out: [
      "DraftFolder:PullRow",
      "DraftThreadHeader:DraftThreadHeader",
      "NewTaskContextPickerScreens:NewTaskBranchPickerRouteScreen",
      "use-selected-thread-git-actions",
      "use-worktree-repository-choices",
    ],
  },
  {
    because: "a pull request is read from another machine only when one holds the same project",
    out: ["pullRequestRouting"],
  },
  {
    because: "the server of the demo says it has none",
    out: [
      "getThreadLinkMetadata: orchestration:loadThreadLinkMetadata",
      "projects:projectEnvironment.openScratch",
      "server:serverEnvironment.updateProvider: SettingsEnvironmentDetailRouteScreen:EnvironmentDetail",
      "shell:shellEnvironment.openInEditor: ThreadHeader:ThreadHeader",
      "threads:olderSettledThreads",
      "threads:threadEnvironment.uploadFeedback: use-thread-composer-state:useThreadComposerState",
    ],
  },
  {
    because: "it names a request and sends another",
    out: ["searchThreadStream: client:subscribeDynamicMapped"],
  },
  {
    because: "the demo holds none",
    out: [
      "AutomationProposalPage",
      "AutomationRunScreen",
      "DesignScreen",
      "DevicePreviewRouteScreen",
      "DevicesScreen",
      "FileMarkdownPreview",
      "InboxDecision:useBetweenBotsDecision",
      "InboxDecision:useIssuePlanDecision",
      "LinkBadgeSheet",
      "McpAppWebView",
      "McpServerIconsContext",
      "McpSignInSheet",
      "NativeChildWorkSheet",
      "NewBotPage: DiscussionsList:DiscussionsList",
      "PullRequestGuideScreen:PullRequestGuideContent",
      "SecretRequestCard:PendingSecretRequestForm",
      "SourceControlAppAccessNotice",
      "ThreadFeed:MessageAttachmentFile",
      "ThreadFeed:ThreadAutomationMessageRow",
      "ThreadReplyDeliverables:ReplyFileRow",
      "WorkflowQuestionCard",
      "WorkflowRunRouteScreen",
      "assets:botPhotoUrlAtom",
      "assets:spaceImageUrlAtom",
      "assets:refreshAssetUrl",
      "assets:useAssetUrlState",
      "assets:useRefreshAssetUrl",
      "commands:persistAttachments",
      "composerContextClipboard:importAttachment",
      "device:threadDevicePreviewCountAtom",
      "getTurnItem: threads:makeEnvironmentThreadState",
      "mediaActions",
      "orchestration:orchestrationEnvironment.threadLinkMetadata",
      "orchestration:orchestrationEnvironment.turnItem",
      "projectsMutate: commands:mutateProject",
      "sourceControl:sourceControlEnvironment.cancelProjectClone: NewTaskDraftScreen:NewTaskDraftScreen",
      "sourceControl:sourceControlEnvironment.retryProjectClone: NewTaskDraftScreen:NewTaskDraftScreen",
      "use-worktree-setup",
      "useFileChipShare",
      "useMarkdownImageSource",
      "useThreadWorkspace:useMissingWorkspace",
      "vcs:vcsEnvironment.cancelWorktreeSetup: ThreadRouteScreen:ThreadRouteContent",
    ],
  },
];

const methods = new Map<string, string>(
  Object.entries({ ...WS_METHODS, ...ORCHESTRATION_V2_WS_METHODS }),
);
const isAnswered = (rpc: string) => demoAnswers(methods.get(rpc) ?? rpc);

/** Walks from the first screen of the demo to every page that it can open. */
function walkTheDemo() {
  const graph = readScreenGraph();
  const out = new Set(OUT_OF_THE_DEMO.flatMap((group) => group.out));
  const hidden = new Set<string>(HIDDEN_IN_DEMO);
  const cameFrom = new Map<string, string | null>();
  const queue: Declaration[] = [];
  const pages = new Set<string>();
  const met = new Set<string>();
  const unanswered = new Set<string>();
  const unasked = new Set<string>();
  const hiddenYetOpened = new Set<string>();

  const isOut = (declaration: Declaration) => {
    const whole = labelOf({ ...declaration, member: null });
    const label = [labelOf(declaration), whole, whole.slice(0, whole.indexOf(":"))].find((each) =>
      out.has(each),
    );
    if (label !== undefined) met.add(label);
    return label !== undefined;
  };
  const isExcused = (line: string) => {
    if (out.has(line)) met.add(line);
    return out.has(line);
  };
  const visit = (declaration: Declaration | null, from: string | null) => {
    if (declaration === null || isOut(declaration)) return;
    const label = labelOf(declaration);
    const key = `${declaration.file} ${label}`;
    if (cameFrom.has(key)) return;
    cameFrom.set(key, from);
    queue.push(declaration);
  };
  const openPage = (page: string, from: string | null) => {
    if (pages.has(page)) return;
    pages.add(page);
    visit(graph.screenOf(page), from);
  };
  const pathTo = (key: string) => {
    const path: string[] = [];
    for (let at: string | null = key; at !== null; at = cameFrom.get(at) ?? null) {
      path.push(at.slice(at.indexOf(" ") + 1));
    }
    return path.slice(0, 5).join(" < ");
  };

  visit(graph.root, null);
  openPage("Home", null);
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    const label = labelOf(at);
    const key = `${at.file} ${label}`;
    const leads = graph.leadsOf(at);
    const asksFirst = new Set(leads.permissions.map(labelOf));
    for (const rpc of leads.rpcs) {
      if (!isAnswered(rpc) && !isExcused(`${rpc}: ${label}`)) {
        unanswered.add(`${rpc}: ${pathTo(key)}`);
      }
    }
    for (const page of leads.pages) {
      const asks =
        leads.pagesAsked.has(page) || (leads.asksForListed && leads.listedPages.has(page));
      if (!hidden.has(page)) openPage(page, key);
      else if (!asks && !isExcused(`${page}: ${label}`)) {
        hiddenYetOpened.add(`${page}: ${label}`);
      }
    }
    for (const next of leads.next) {
      const command = graph.leadsOf(next);
      const refused = command.isCommand ? [...command.rpcs].filter((rpc) => !isAnswered(rpc)) : [];
      const asks = asksFirst.has(labelOf(next)) || refused.every((rpc) => leads.rpcsAsked.has(rpc));
      if (refused.length === 0) visit(next, key);
      else if (!asks && !isOut(next)) {
        const line = `${labelOf(next)}: ${label}`;
        if (!isExcused(line)) unasked.add(line);
      }
    }
  }
  const sorted = (found: ReadonlySet<string>) => [...found].sort();
  return {
    pages,
    unanswered: sorted(unanswered),
    unasked: sorted(unasked),
    hiddenYetOpened: sorted(hiddenYetOpened),
    stale: [...out].filter((label) => !met.has(label)).sort(),
  };
}

describe("the screens of the demo", () => {
  const demo = walkTheDemo();

  it("finds its way through the app", () => {
    expect(demo.pages.size).toBeGreaterThan(60);
  });
  it("only ask for what the demo answers", () => {
    expect(demo.unanswered).toEqual([]);
  });
  it("ask for the permission of a command the demo refuses before they offer it", () => {
    expect(demo.unasked).toEqual([]);
  });
  it("open no page the demo hides", () => {
    expect(demo.hiddenYetOpened).toEqual([]);
  });
  it("leave out only what the demo lacks", () => {
    for (const { because, capability, scope } of OUT_OF_THE_DEMO) {
      if (capability !== undefined) expect(DEMO_CAPABILITIES[capability], because).not.toBe(true);
      if (scope !== undefined) expect(sessionGrantsScope(DEMO_SESSION_STATE, scope)).toBe(false);
    }
  });
  it("leave nothing out for a reason that is gone", () => {
    expect(demo.stale).toEqual([]);
  });
});
