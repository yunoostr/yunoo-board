import { EnvironmentId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import type { PendingUserInput } from "@yunoo/client-runtime/work-log/thread-feed";
import type { ReactNode } from "react";
import type { SharedValue } from "react-native-reanimated";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const { Box } = vi.hoisted(() => ({
  Box: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT };
});
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Pressable: Box,
  ScrollView: Box,
  View: Box,
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: Box },
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ value }),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { children: ReactNode; accessibilityRole?: string }) => (
    <span data-role={props.accessibilityRole}>{props.children}</span>
  ),
}));
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("../../state/bot-directory", () => ({ useBot: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: () => null }));
vi.mock("./QuestionAttachments", () => ({ QuestionAttachments: () => null }));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: { markdown: string; textStyle: string }) => (
    <p data-style={props.textStyle}>{props.markdown}</p>
  ),
}));
vi.mock("../../native/useOpenPullRequest", () => ({ useOpenPullRequest: () => vi.fn() }));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({
    nativeTextStyle: "body",
    contextTextStyle: "context",
    titleTextStyle: "title",
  }),
}));
vi.mock("../../state/entities", () => ({ useLiveThreadLinkLabels: (text: string) => text }));

import { PendingUserInputCard } from "./PendingUserInputCard";

const CONTEXT = "COU-875 is merged (PR #367). No Firefox ticket is running.";
// As ClaudeAdapterV2 maps AskUserQuestion: the question text is its id.
const TICKETS = `${CONTEXT} Do I start the remaining tickets?`;
const REPORT = `${CONTEXT} Do I send the final report?`;
const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("request"),
  createdAt: "2026-12-21T10:00:00.000Z",
  dismissible: false,
  responseCapability: "live",
  questions: [
    {
      id: TICKETS,
      header: "Tickets",
      question: TICKETS,
      multiSelect: false,
      options: [{ label: "Yes", description: "Yes" }],
    },
    {
      id: REPORT,
      header: "Report",
      question: REPORT,
      multiSelect: false,
      options: [{ label: "No", description: "No" }],
    },
  ],
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));

it("asks each question in large type, under the context they share, small and once", async () => {
  const value: SharedValue<number> = {
    value: 0,
    get: () => 0,
    set: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    modify: () => undefined,
  };
  await act(() =>
    root.render(
      <PendingUserInputCard
        environmentId={EnvironmentId.make("environment")}
        botId={null}
        threadId={ThreadId.make("thread")}
        workspaceRoot={null}
        canOperateThread
        pendingUserInput={prompt}
        maxHeight={value}
        collapsed={false}
        onToggleCollapsed={vi.fn()}
        cardProgress={value}
        cardCoverage={value}
        drafts={{}}
        answers={null}
        respondingUserInputId={null}
        onSelectOption={vi.fn()}
        onChangeCustomAnswer={vi.fn()}
        onSubmit={vi.fn(async () => undefined)}
        onDismiss={vi.fn(async () => undefined)}
      />,
    ),
  );
  // The context small once, then each question as Markdown in large type.
  expect(
    Array.from(container.querySelectorAll("p"), (p) => [p.textContent, p.dataset.style]),
  ).toEqual([
    [CONTEXT, "context"],
    ["Do I start the remaining tickets?", "title"],
    ["Do I send the final report?", "title"],
  ]);
});
