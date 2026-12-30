import { EnvironmentId, InboxItem, ThreadId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const { children, nothing, app, stubs } = vi.hoisted(() => ({
  stubs: () => import("../../features/automations/testing/nativeStubs"),
  nothing: () => null,
  children: (props: { readonly children?: ReactNode }) => props.children,
  app: {
    inFrame: true,
    entry: null as object | null,
    request: null as object | null,
    asked: null as object | null,
    missing: "loading",
    dispatch: vi.fn(),
    markRead: vi.fn(),
  },
}));

vi.mock("gt-react-native", async (original) => {
  const gt = await original<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mFallback };
});
vi.mock("react-native", stubs);
vi.mock("react-native-safe-area-context", stubs);
vi.mock("../../components/ui/AppActivityIndicator", stubs);
vi.mock("../../components/ui/AppBar", stubs);
vi.mock("../../components/ui/ScreenScrollView", stubs);
vi.mock("../../components/RelativeTime", () => ({ RelativeTime: nothing }));
vi.mock("@react-navigation/native", () => ({
  StackActions: {
    replace: (name: string, params: object) => ({ type: "REPLACE", name, params }),
  },
  useNavigation: () => navigation,
}));
vi.mock("../../features/connection/useRetryEnvironment", () => ({ useRetryEnvironment: nothing }));
vi.mock("../../features/inbox/AutomationRequest", () => ({
  AutomationRequestText: () => <p>the whole text</p>,
  AutomationRequestActions: ({ hasLeft }: { readonly hasLeft: boolean }) =>
    hasLeft ? null : <button>Approve</button>,
}));
vi.mock("../../features/inbox/automationRequestText", () => ({
  useItemTitle: () => "Post this review?",
  useOriginText: () => () => "",
}));
vi.mock("../../features/inbox/InboxItemScreen", () => ({
  InboxItemScreen: () => <p>current design</p>,
  useLinkedInboxItem: () => ({
    entry: app.entry,
    request: app.request,
    lastRequest: app.request,
    asked: app.asked,
    lastAsked: app.asked,
    missing: app.missing,
  }),
}));
vi.mock("../../features/inbox/questionBlocks", () => ({ askedIn: () => ({ body: [] }) }));
vi.mock("../../features/inbox/WorkflowQuestion", () => ({
  WorkflowQuestionBody: () => <button>Publish</button>,
}));
vi.mock("../../features/inbox/useMarkInboxItemRead", () => ({
  useMarkInboxItemRead: app.markRead,
}));
vi.mock("../../features/layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => nothing,
}));
vi.mock("../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "en" }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenWebLink: nothing }));
vi.mock("../../state/inbox", () => ({
  useInboxItem: () => app.entry,
  useInboxBotName: () => () => "Colette",
}));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({ presentation: { entry: { target: { label: "Studio" } } } }),
}));
vi.mock("../frame/new-frame-context", () => ({ useInFramePage: () => app.inFrame }));
vi.mock("../NdEmptyState", () => ({ NdEmptyState: children }));
vi.mock("../NdFade", () => ({ NdFade: nothing }));
vi.mock("../NdIcon", () => ({ NdIcon: nothing }));
vi.mock("../NdRow", () => ({
  NdRow: ({ title }: { readonly title: string }) => <button>{title}</button>,
}));
vi.mock("../NdText", () => ({ NdText: children }));
vi.mock("../rows/RowFormSurface", () => ({ RowFormSurface: children }));
vi.mock("./InboxFace", () => ({ InboxFace: nothing }));

import { InboxItemRouteScreen } from "./InboxItemPage";
import { SettledInboxItem } from "./OpenedInboxItem";

const navigation = { dispatch: app.dispatch, goBack: vi.fn(), navigate: vi.fn() };
const environmentId = EnvironmentId.make("studio");
const item = Schema.decodeSync(InboxItem)({
  id: "question:1",
  threadId: "thread",
  botId: "colette",
  projectId: "pottery",
  title: "Evening class",
  summary: "",
  createdAt: "2026-12-19T10:48:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "question",
  requestId: "request",
  responseCapability: "live",
  questions: [
    {
      id: "q1",
      header: "Send",
      question: "Send the announcement?",
      options: [{ label: "Send", description: "Now." }],
    },
  ],
  ask: { type: "answer" },
});

let container: HTMLDivElement;
let root: Root;
const render = (node: ReactNode) => act(() => root.render(node));
const open = (itemId = "question:1") =>
  render(<InboxItemRouteScreen route={{ params: { environmentId: "studio", itemId } }} />);
const buttons = () => [...container.querySelectorAll("button")].map((each) => each.textContent);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(app, { inFrame: true, entry: null, request: null, asked: null });
  app.missing = "loading";
  app.dispatch.mockClear();
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));

it("gives its place to the conversation of the thread, opened on the request", () => {
  open();
  expect(app.dispatch).not.toHaveBeenCalled();
  app.entry = { environmentId, item };
  open();
  expect(app.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "REPLACE",
    name: "Thread",
    params: { environmentId: "studio", threadId: "thread", inboxItemId: "question:1" },
  });
});

it("keeps a page with a title for what an automation asks, its answers after the text", () => {
  app.request = {
    kind: "approval",
    automationName: "Review new PRs",
    automationId: "a-1",
    doneAt: null,
  };
  open();
  expect(container.querySelector("h1")?.textContent).toBe("Review new PRs");
  expect(container.textContent).toContain("Post this review?the whole text");
  expect(buttons()).toEqual(["See the automation", "Approve"]);
  expect(app.dispatch).not.toHaveBeenCalled();
});

it("keeps a page with a title for what a workflow asks", () => {
  app.asked = {
    run: { runId: "r1", workflow: "publication" },
    question: { runId: "r1", name: "ok", request: { title: "Publish 0.6?", choices: ["Publish"] } },
    createdAt: "2026-12-28T09:00:00.000Z",
  };
  open();
  expect(container.querySelector("h1")?.textContent).toBe("publication");
  expect(container.textContent).toContain("Publish 0.6?");
  expect(buttons()).toEqual(["See the run", "Publish"]);
});

it("says when the item is gone or its machine is away, under a title", () => {
  app.missing = "gone";
  open();
  expect(container.textContent).toBe("InboxThis item no longer exists.");
  app.missing = "offline";
  open("question:2");
  expect(container.textContent).toBe("InboxStudio is offline. Try again when it answers.");
});

it("leaves the page of the current design as it is", () => {
  app.inFrame = false;
  app.entry = { environmentId, item };
  open();
  expect(container.textContent).toBe("current design");
  expect(app.dispatch).not.toHaveBeenCalled();
});

it("says what was decided over the conversation, without a button, once it is settled", () => {
  const settled = (threadId = item.threadId) =>
    render(<SettledInboxItem environmentId={environmentId} threadId={threadId} itemId={item.id} />);
  app.entry = { environmentId, item };
  settled();
  expect(container.textContent).toBe("");
  app.entry = {
    environmentId,
    item: { ...item, doneAt: "2026-12-20T10:00:00.000Z", outcome: "answered" },
  };
  settled();
  expect(container.textContent).toContain("You answered Colette");
  expect(container.textContent).toContain("Send the announcement?");
  expect(buttons()).toEqual([]);
  // The page went on to another thread.
  settled(ThreadId.make("other"));
  expect(container.textContent).toBe("");
});
