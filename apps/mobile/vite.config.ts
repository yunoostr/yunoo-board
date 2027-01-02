import * as NodeModule from "node:module";
import * as NodeURL from "node:url";
import { defineConfig, normalizePath } from "vite-plus";
import "vite-plus/test/config";

const reactTests = [
  "src/i18n/I18nProvider.test.tsx",
  "src/features/links/useLinkBadges.test.tsx",
  "src/native/useEnrichedLinkVariants.test.tsx",
  "src/features/bots/BotTaskGroups.test.tsx",
  "src/features/bots/WithoutBotRows.test.tsx",
  "src/features/bots/useNewChatSelection.test.tsx",
  "src/state/spaces.test.tsx",
  "src/features/threads/useThreadGroupActions.test.tsx",
  "src/components/badgePop.test.tsx",
  "src/components/BotFace.test.tsx",
  "src/components/Bouille.test.tsx",
  "src/new-design/NdRow.test.tsx",
  "src/new-design/NdSheet.test.tsx",
  "src/new-design/inbox/InboxItemPage.test.tsx",
  "src/new-design/lists/newIssueDraft.test.tsx",
  "src/new-design/git/GitSheets.test.tsx",
  "src/new-design/review/PullRequestFoot.test.tsx",
  "src/new-design/requests/ApprovalAnswers.test.tsx",
  "src/new-design/requests/AnswerInPlace.test.tsx",
  "src/new-design/requests/AskRow.test.tsx",
  "src/new-design/requests/QuestionCard.test.tsx",
  "src/new-design/requests/useCoveredEnd.test.tsx",
  "src/new-design/requests/usePageReading.test.tsx",
  "src/new-design/requests/useReading.test.tsx",
  "src/new-design/atelier/useServerAccess.test.tsx",
  "src/new-design/vault/useKeyForm.test.tsx",
  "src/new-design/automations/AutomationProposalPage.test.tsx",
  "src/new-design/bot/BotProfile.test.tsx",
  "src/new-design/bot/BotReading.test.tsx",
  "src/new-design/bot/NewBotPage.test.tsx",
  "src/new-design/lists/IssuePullRequestRow.test.tsx",
  "src/new-design/new-message/NewMessageFaces.test.tsx",
  "src/new-design/new-message/useWriteToBot.test.tsx",
  "src/new-design/threads/BotThreadsSheet.test.tsx",
  "src/features/connection/useConnectionController.test.tsx",
  "src/features/home/HostPressurePill.test.tsx",
  "src/features/inbox/ThreadInboxDecision.test.tsx",
  "src/features/inbox/InboxDecision.test.tsx",
  "src/features/inbox/InboxDecisionView.test.tsx",
  "src/features/inbox/AutomationRequest.test.tsx",
  "src/features/inbox/WorkflowQuestion.test.tsx",
  "src/features/threads/AppCallCard.test.tsx",
  "src/features/threads/PendingUserInputCard.test.tsx",
  "src/features/threads/ThreadQueueControl.test.tsx",
  "src/features/threads/BotWaitPanel.test.tsx",
  "src/features/threads/BotMailRows.test.tsx",
  "src/state/thread-inbox-decision.test.tsx",
  "src/features/automations/AutomationsScreen.test.tsx",
  "src/features/automations/AutomationRunNow.test.tsx",
  "src/features/automations/AutomationRunScreen.test.tsx",
  "src/features/browser/LocalPreviewRouteScreen.test.tsx",
  "src/features/browser/PreviewStreamWebView.test.tsx",
  "src/features/design/DesignWebView.test.tsx",
  "src/features/settings/ReadAloudSection.test.tsx",
  "src/features/settings/components/WorktreeUsageSection.test.tsx",
  "src/features/push/PushKindSwitches.test.tsx",
  "src/features/keyboard/hardwareKeyboardCommands.test.tsx",
  "src/features/threads/useSubmitAfterNativeImages.test.tsx",
  "src/features/threads/git/GitBranchesSheet.test.tsx",
  "src/features/threads/git/GitConfirmSheet.test.tsx",
  "src/features/threads/git/GitCommitSheet.test.tsx",
  "src/features/threads/new-task-flow-provider.test.tsx",
  "src/features/layout/workspace/WorkspaceSectionToolbar.test.tsx",
  "src/features/layout/workspace/workspace-tabs-state.test.ts",
  "src/state/use-thread-pr.demand.test.tsx",
  "src/features/threads/git/GitBranchesSheet.occupancy.test.tsx",
  "src/features/threads/git/GitBranchesSheet.pagination.test.tsx",
  "src/features/files/useFileTreeEntries.test.tsx",
  "src/features/files/source-file-document.test.ts",
  "src/features/projects/AddProjectScreen.test.ts",
  "src/lib/useMediaVideoPlayback.test.tsx",
  "src/features/pull-requests/usePullRequestEnvironmentFallback.test.tsx",
  "src/lib/filePreview.test.ts",
  "src/features/threads/thread-inspector-navigation.test.tsx",
  "src/features/diffs/nativeReviewDiffSurface.test.tsx",
  "src/features/pull-requests/usePullRequestDiff.test.tsx",
  "src/components/ui/Dialog.android.test.tsx",
  "src/features/pull-requests/usePullRequestList.test.tsx",
  "src/features/pull-requests/PullRequestInlineCommentScreen.test.tsx",
  "src/features/pull-requests/usePullRequestSending.test.tsx",
  "src/components/ui/AppBar.android.test.tsx",
  "src/components/ui/AppBar.test.tsx",
  "src/components/ui/SearchField.test.tsx",
  "src/features/files/ZipArchiveView.test.tsx",
  "src/features/files/WorkspaceFileWebPreview.test.tsx",
  "src/features/pull-requests/guide/useReviewGuide.test.tsx",
  "src/features/settings/SettingsServerControlsRouteScreen.test.tsx",
  "src/features/settings/SettingsScheduledTasksRouteScreen.test.tsx",
  "src/features/settings/components/BranchNamingSettings.test.tsx",
  "src/features/threads/ThreadMarkdownImage.test.tsx",
  "src/features/threads/MessageActions.test.tsx",
  "src/new-design/chat/ChatDesign.test.tsx",
  "src/components/ui/FilePreviewSession.test.tsx",
  "src/features/threads/UsageLimitRecoveryCard.test.tsx",
  "src/features/threads/ChildThreadReport.test.tsx",
  "src/features/threads/QueuedThreadCard.test.tsx",
  "src/features/threads/NewTaskDraftRouteScreen.test.tsx",
  "src/native/NativeHeaderToolbar.test.tsx",
  "src/components/ComposerEditor.ios.test.tsx",
  "src/native/YunooComposerEditor.android.test.tsx",
  "src/native/V5StackHeader.ios.test.tsx",
  "src/native/createV5StackNavigator.ios.test.tsx",
  "src/native/useRetryingImageSource.test.tsx",
  "src/state/automationWaits.test.tsx",
  "src/state/bot-directory.test.tsx",
  "src/state/queries.debounce.test.tsx",
  "src/state/use-vcs-action-state.test.tsx",
  "src/features/terminal/useTerminalExitNavigation.test.tsx",
  "src/features/threads/use-composer-command-menu.select.test.tsx",
  "src/features/threads/use-composer-command-menu.numbers.test.tsx",
  "src/features/threads/ComposerCommandPopover.test.tsx",
  "src/features/links/useComposerLinks.test.tsx",
  "src/state/linearIssueSearch.test.tsx",
  "src/features/workflows/WorkflowRunRouteScreen.test.tsx",
  "src/features/workflows/WorkflowStepSheet.test.tsx",
  "src/features/threads/ThreadScreenHost.test.tsx",
  "src/features/threads/useThreadListV2.test.tsx",
  "src/features/home/home-route-visibility.test.tsx",
  "src/features/connection/ConnectionsNewRouteScreen.test.tsx",
  "src/features/welcome/WorkspaceHomeScreen.test.tsx",
  "src/features/devices/device-stream.browser.test.ts",
  "src/features/keyboard/keyboardControllerState.test.tsx",
  "src/widgets/SubscriptionUsageCoordinator.test.tsx",
];

const sourceRoot = `${normalizePath(NodeURL.fileURLToPath(new URL("./src", import.meta.url)))}/`;
const require = NodeModule.createRequire(import.meta.url);
const babel: {
  transformAsync: (
    code: string,
    options: Record<string, unknown>,
  ) => Promise<{ code?: string | null; map?: object | null } | null>;
} = require("@babel/core");
const babelConfig = require("./babel.config.js")({ cache: () => {} });
const testPlatform = process.env.YUNOO_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios";

const WEB_VIEW_SCRIPTS: Record<string, string> = {
  "@yunoo/mobile-preview-stream": 'export default "";',
  "@yunoo/mobile-design-view": 'export const script = ""; export const fonts = "";',
};

export default defineConfig({
  resolve: {
    // gt-react-native loads react-native; its testing entry does not, and renders English with no provider.
    alias: [{ find: /^gt-react-native$/, replacement: "gt-react-native/testing" }],
  },
  test: {
    hookTimeout: 60_000,
    testTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["**/*.test.{ts,tsx,mjs}"],
          exclude: ["**/node_modules/**", ...reactTests],
          setupFiles: [
            "../../packages/shared/src/testing/longTempDir.ts",
            "../../packages/shared/src/testing/providerEnv.ts",
            "../../packages/shared/src/testing/gitEnv.ts",
          ],
        },
      },
      {
        extends: true,
        plugins: [
          {
            // Metro builds these scripts; the tests of what generates them run the real ones.
            name: "mobile-webview-scripts",
            resolveId: (id) => (id in WEB_VIEW_SCRIPTS ? `\0${id}` : undefined),
            load: (id) => WEB_VIEW_SCRIPTS[id.slice(1)],
          },
          {
            name: `mobile-release-react-compiler-${testPlatform}`,
            enforce: "pre",
            async transform(code, id) {
              if (
                !normalizePath(id).startsWith(sourceRoot) ||
                !/\.tsx?$/.test(id) ||
                /\.test\.tsx?$/.test(id)
              ) {
                return;
              }
              const result = await babel.transformAsync(code, {
                ...babelConfig,
                presets: babelConfig.presets.map(([name, options]: [string, object]) => [
                  require.resolve(name),
                  // Vite runs in Node; inline Babel helpers instead of Metro runtime imports.
                  { ...options, enableBabelRuntime: false },
                ]),
                filename: id,
                babelrc: false,
                configFile: false,
                sourceMaps: true,
                caller: {
                  name: "metro",
                  bundler: "metro",
                  platform: testPlatform,
                  isDev: false,
                  isServer: false,
                  isNodeModule: false,
                  supportsStaticESM: true,
                  supportsReactCompiler: true,
                },
              });
              if (result?.code) return { code: result.code, map: result.map };
            },
          },
        ],
        test: {
          name: "react",
          include: reactTests,
          // Native components mock React Native and render through react-dom in these tests.
          environment: "jsdom",
          setupFiles: [
            "../../packages/shared/src/testing/providerEnv.ts",
            "../../packages/shared/src/testing/gitEnv.ts",
          ],
        },
      },
    ],
  },
});
