import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";
import { EnvironmentId, InboxItem } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { InboxDecisionView } from "./InboxDecisionView";

type ViewProps = Parameters<typeof InboxDecisionView>[0];
const view = vi.hoisted(() => ({ props: null as ViewProps | null }));
const respond = vi.hoisted(() => vi.fn());

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mFallback };
});
vi.mock("./InboxDecisionView", () => ({
  InboxDecisionView: (props: ViewProps) => {
    view.props = props;
    return null;
  },
}));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../native/useOpenPullRequest", () => ({ useOpenPullRequest: () => vi.fn() }));
vi.mock("../../state/entities", () => ({ useEnvironmentServerConfig: () => null }));
vi.mock("../../state/inbox", async () => ({
  inboxDecision: (await import("../../state/inbox-decision")).inboxDecision,
  inboxEnvironment: {},
  useInboxBotName: () => () => null,
  useInboxEnvironmentOffline: () => false,
}));
vi.mock("../../state/preferences", () => ({ mobilePreferencesAtom: {} }));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({ presentation: null }),
}));
vi.mock("../../state/pull-requests", () => ({ composerPullRequests: {} }));
vi.mock("../../state/session", () => ({ useEnvironmentScopeDenied: () => false }));
vi.mock("../../state/threads", () => ({ threadEnvironment: {} }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => respond }));

import { InboxDecision } from "./InboxDecision";

// As ClaudeAdapterV2 maps AskUserQuestion: the question text is its id.
const TICKETS = "COU-875 is merged. Do I start the remaining tickets?";
const REPORT = "COU-875 is merged. Do I send the final report?";
const entry: EnvironmentInboxItem = {
  environmentId: EnvironmentId.make("environment"),
  item: Schema.decodeSync(InboxItem)({
    id: "item",
    threadId: "thread",
    botId: null,
    projectId: "project",
    title: "COU-875",
    summary: "Here is where we stand: **COU-876** has no thread.",
    createdAt: "2026-12-19T10:48:00.000Z",
    readAt: null,
    doneAt: null,
    kind: "question",
    requestId: "request",
    responseCapability: "live",
    questions: [
      {
        id: TICKETS,
        header: "Tickets",
        question: TICKETS,
        multiSelect: true,
        options: [
          { label: "COU-876", description: "COU-876" },
          { label: "COU-873", description: "COU-873" },
        ],
      },
      {
        id: REPORT,
        header: "Report",
        question: REPORT,
        options: [
          { label: "Yes", description: "Yes" },
          { label: "No report", description: "No report" },
        ],
      },
    ],
    ask: { type: "answer" },
  }),
};

let container: HTMLDivElement;
let root: Root;
const render = () => act(() => root.render(<InboxDecision entry={entry} layout="stack" />));
const props = () => {
  if (view.props === null) throw new Error("InboxDecisionView did not render");
  return view.props;
};

beforeEach(() => {
  container = document.createElement("div");
  root = createRoot(container);
  view.props = null;
  respond.mockReset();
});
afterEach(() => act(() => root.unmount()));

it("asks each question in large type, under the bot's message and the lead they share", async () => {
  await render();
  expect(props().context).toBe(
    "Here is where we stand: **COU-876** has no thread.\n\nCOU-875 is merged.",
  );
  expect(props().questions?.map((question) => [question.title, question.multiSelect])).toEqual([
    ["Do I start the remaining tickets?", true],
    ["Do I send the final report?", false],
  ]);
});

it("keeps the picks of an answer that was not sent", async () => {
  respond.mockRejectedValue(new Error("offline"));
  await render();
  await act(() => props().questions?.[0]?.onSelect(1));
  await act(() => props().questions?.[1]?.onSelect(1));
  expect(props().primary?.label).toBe("Send answer");
  await act(async () => props().primary?.onPress());
  expect(respond).toHaveBeenCalledOnce();

  // The item comes back: a new block finds the picks where the owner left them.
  await act(() => root.unmount());
  root = createRoot(container);
  view.props = null;
  await render();
  expect(props().questions?.map((question) => question.options.map((o) => o.selected))).toEqual([
    [false, true],
    [false, true],
  ]);
  expect(props().primary?.label).toBe("Send answer");
});
