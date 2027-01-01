import { createMemoryHistory } from "@tanstack/react-router";
import {
  NodeId,
  type OrchestrationV2TurnItem,
  PlanId,
  type ProviderApprovalDecision,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import { ASKER, LEA, serveBotTeam } from "../../test/botTeam";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  installFakeEnvironment,
  threadWithHistory,
  updateThreads,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

// Nothing the app loads on demand ever arrives here: no request may depend on it.
vi.mock(import("~/lib/chunk"), async (original) => ({
  ...(await original()),
  defineChunk: () => ({
    current: () => null,
    load: () => new Promise(() => {}),
    preload: () => {},
    subscribe: () => () => {},
  }),
}));

// A request takes no press as it opens: moved on, the clock says that this is over.
const clock = vi.hoisted(() => ({ ahead: 0 }));
const realNow = performance.now.bind(performance);
vi.spyOn(performance, "now").mockImplementation(() => realNow() + clock.ahead);
const settle = () => void (clock.ahead += 550);

type Request = NonNullable<FakeThread["runtimeRequests"]>[number];
type Ask = { readonly request: Request; readonly item: OrchestrationV2TurnItem };
type ApprovalItem = Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }>;
type QuestionItem = Extract<OrchestrationV2TurnItem, { readonly type: "user_input_request" }>;

const LIVE: Request["responseCapability"] = {
  type: "live",
  providerSessionId: ProviderSessionId.make("session"),
};
const at = (minute: number) =>
  DateTime.makeUnsafe(`2027-01-04T09:${String(minute).padStart(2, "0")}:00.000Z`);

const request = (id: string, kind: Request["kind"], minute: number): Request => ({
  id: RuntimeRequestId.make(id),
  nodeId: NodeId.make(`${id}-node`),
  providerTurnId: null,
  nativeRequestRef: null,
  kind,
  status: "pending",
  responseCapability: LIVE,
  createdAt: at(minute),
  resolvedAt: null,
});

const HISTORY = threadWithHistory(ASKER, 1);
const itemBase = (id: string, minute: number) => ({
  ...HISTORY.items.at(-1)!,
  id: TurnItemId.make(id),
  ordinal: 10 + minute,
  startedAt: at(minute),
  completedAt: at(minute),
  updatedAt: at(minute),
});

const approval = (id: string, minute: number, said: Partial<ApprovalItem>): Ask => {
  const requestKind = said.requestKind ?? "command";
  return {
    request: request(id, requestKind, minute),
    item: {
      ...itemBase(id, minute),
      type: "approval_request",
      requestId: RuntimeRequestId.make(id),
      requestKind,
      ...said,
    } as OrchestrationV2TurnItem,
  };
};

const question = (id: string, minute: number, questions: QuestionItem["questions"]): Ask => ({
  request: request(id, "user_input", minute),
  item: {
    ...itemBase(id, minute),
    type: "user_input_request",
    requestId: RuntimeRequestId.make(id),
    questions,
  } as OrchestrationV2TurnItem,
});

const settled = (ask: Ask, decision?: ProviderApprovalDecision): Ask => ({
  ...ask,
  request: {
    ...ask.request,
    status: "resolved",
    resolvedAt: at(50),
    ...(decision === undefined ? {} : { decision }),
  },
});

const threadAsking = (asks: ReadonlyArray<Ask>, id = ASKER): FakeThread => {
  const base = threadWithHistory(id, 1);
  const waiting = asks.find((ask) => ask.request.status === "pending");
  return {
    ...base,
    title: "The poster",
    shell: {
      botId: LEA.id,
      pendingRuntimeRequest:
        waiting === undefined
          ? null
          : {
              id: waiting.request.id,
              kind: waiting.request.kind,
              createdAt: waiting.request.createdAt,
            },
    },
    runtimeRequests: asks.map((ask) => ask.request),
    items: [...base.items, ...asks.map((ask) => ask.item)],
  };
};

async function open(threads: ReadonlyArray<FakeThread>) {
  await page.viewport(1440, 900);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  // Léa and her team, whose thread this is.
  serveBotTeam();
  const cleanup = new AsyncDisposableStack();
  cleanup.use(installFakeEnvironment(threads, { acceptCommands: true }));
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${ASKER}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  return cleanup;
}

const answers = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "runtime-request.respond"
      ? [{ requestId: command.requestId, decision: command.decision, answers: command.answers }]
      : [],
  );
const card = () => page.getByTestId("ask-card");
const button = (name: string) => card().getByRole("button", { name, exact: true });

const SCRIPT = Array.from({ length: 60 }, (_, line) => `kiln set ${line} --bowl "row ${line}"`)
  .concat("kiln fire --all")
  .join("\n");

it("shows all a command would run, where, who wrote it, and sends one answer", async () => {
  await using _app = await open([
    threadAsking([approval("fire", 1, { prompt: SCRIPT, reason: "The bowls are dry." })]),
  ]);
  await expect.element(card()).toHaveAccessibleName("Léa wants to run a command");
  await expect.element(card()).toMatchTextContent("The bowls are dry.");
  await expect.element(card()).toMatchTextContent("61 lines, in this order");
  await expect.element(card()).toMatchTextContent("Written by Léa");
  await expect.element(card()).toMatchTextContent("Scroll to read all of it.");
  const text = card().getByLabelText("The exact text");
  await expect.element(text).toMatchTextContent('kiln set 0 --bowl "row 0"');
  await expect.element(text).toMatchTextContent("kiln fire --all");
  // The timeline does not ask a second time.
  expect(page.getByLabelText("The exact text").elements()).toHaveLength(1);
});

it("keeps the conversation and its request in sight until a maximized panel can show", async () => {
  const threadRef = { environmentId: ENVIRONMENT_ID, threadId: ASKER };
  useRightPanelStore.getState().open(threadRef, "files");
  useRightPanelStore.getState().setMaximized(threadRef, true);
  using cleanup = new DisposableStack();
  cleanup.defer(() => useRightPanelStore.getState().close(threadRef));
  await using _app = await open([threadAsking([approval("fire", 1, { prompt: "kiln fire" })])]);
  await expect.element(card()).toBeVisible();
  expect(card().element().closest("[inert]")).toBeNull();
});

it("lets nothing leave on a double click or as the request opens", async () => {
  const first = approval("first", 1, { prompt: "kiln fire" });
  const second = approval("second", 2, { prompt: "kiln cool" });
  await using _app = await open([threadAsking([first, second])]);
  await expect.element(card()).toMatchTextContent("kiln fire");
  await expect.element(card()).toMatchTextContent("1 of 2");
  await expect.element(card()).not.toMatchTextContent("kiln cool");

  // As it opens, a press was meant for something else.
  clock.ahead -= 60_000;
  await button("Allow").click();
  expect(answers()).toEqual([]);
  clock.ahead += 60_000;

  settle();
  await button("Allow").dblClick();
  await expect.poll(answers).toHaveLength(1);
  expect(answers()[0]).toMatchObject({ requestId: "first", decision: "accept" });

  updateThreads([threadAsking([settled(first, "accept"), second])]);
  await expect.element(card()).toMatchTextContent("kiln cool");
  settle();
  await button("Refuse").click();
  await expect.poll(answers).toHaveLength(2);
  expect(answers()[1]).toMatchObject({ requestId: "second", decision: "decline" });
});

it("waits for a request's text before offering to allow it", async () => {
  const ask = approval("fire", 1, { prompt: "kiln fire" });
  const asking = threadAsking([ask]);
  const early = { ...asking, items: asking.items.filter((item) => item.id !== ask.item.id) };
  await using _app = await open([early]);
  await expect.element(card()).toMatchTextContent("The text of this request has not arrived yet.");
  await expect.element(button("Refuse")).toBeEnabled();
  await expect.element(button("Allow")).not.toBeInTheDocument();
  await expect.element(button("Other answers")).not.toBeInTheDocument();

  // A press that lands as the text arrives was not meant for it: here the clock stands still.
  settle();
  const now = realNow() + clock.ahead;
  const still = vi.spyOn(performance, "now").mockImplementation(() => now);
  updateThreads([asking]);
  await expect.element(card()).toMatchTextContent("kiln fire");
  await button("Allow").click();
  await button("Refuse").click();
  expect(answers()).toEqual([]);

  still.mockImplementation(() => realNow() + clock.ahead);
  settle();
  await button("Allow").click();
  await expect.poll(answers).toMatchObject([{ requestId: "fire", decision: "accept" }]);
});

it("offers what the provider offers, with the same decisions", async () => {
  await using _app = await open([
    threadAsking([
      approval("write", 1, {
        requestKind: "file-change",
        prompt: "glaze.md",
        options: [
          { decision: "accept", label: "Yes" },
          { decision: "acceptForSession", label: "Yes, for this session" },
          { decision: "decline", label: "No" },
        ],
      }),
    ]),
  ]);
  settle();
  await button("Other answers").click();
  await page.getByRole("menuitem", { name: "Yes, for this session" }).click();
  await expect.poll(answers).toMatchObject([{ requestId: "write", decision: "acceptForSession" }]);
});

it("says that a request was settled elsewhere, and does not send it again", async () => {
  const ask = approval("fire", 1, { prompt: "kiln fire" });
  await using _app = await open([threadAsking([ask])]);
  await expect.element(card()).toBeVisible();
  updateThreads([threadAsking([settled(ask, "accept")])]);
  await expect.element(page.getByText("This request was allowed elsewhere.")).toBeVisible();
  await expect.element(card()).not.toBeInTheDocument();
  expect(answers()).toEqual([]);
});

it("offers to close the run of a request nothing can answer", async () => {
  const ask = approval("fire", 1, { prompt: "kiln fire" });
  const asking = threadAsking([
    {
      ...ask,
      request: {
        ...ask.request,
        responseCapability: { type: "not_resumable", reason: "The session is over." },
      },
    },
  ]);
  // Its run still waits for the answer that cannot come.
  const runs = asking.runs.map(
    (run) => ({ ...run, status: "running", completedAt: null }) as const,
  );
  await using _app = await open([
    {
      ...asking,
      runs,
      shell: { ...asking.shell, status: "running", activeRunId: runs.at(-1)!.id },
    },
  ]);
  await expect
    .element(card())
    .toMatchTextContent("The agent has stopped: this request can no longer be answered.");
  await expect.element(button("Allow")).not.toBeInTheDocument();
  settle();
  await button("Close this run").click();
  await expect
    .poll(() => dispatchedCommands().filter((command) => command.type === "thread.stop"))
    .toMatchObject([{ threadId: ASKER }]);
});

const GLAZE = question("glaze", 2, [
  {
    id: "color",
    header: "Glaze",
    question: "Which glaze for the bowls?",
    options: [
      { label: "Celadon", description: "Pale green" },
      { label: "Tenmoku", description: "Dark brown" },
    ],
  },
]);
/** The question's card, which stands in the conversation. */
const glazeCard = () => page.getByRole("region", { name: "Léa asks: Which glaze for the bowls?" });

it("asks a question in the conversation, and an approval over the message field", async () => {
  await using _app = await open([
    threadAsking([approval("fire", 1, { prompt: "kiln fire" }), GLAZE]),
  ]);
  await expect.element(glazeCard()).toBeVisible();
  // Each has its own place: neither waits for the other.
  await expect.element(card()).toMatchTextContent("kiln fire");
  await expect.element(card()).not.toMatchTextContent("Which glaze for the bowls?");
  await expect.element(glazeCard().getByRole("button", { name: "Allow" })).not.toBeInTheDocument();
  settle();
  await glazeCard().getByText("Léa is waiting for your answer").click();
  await userEvent.keyboard("2");
  await expect.poll(answers).toMatchObject([{ requestId: "glaze", answers: { color: "Tenmoku" } }]);
});

const PLAN = "# Winter firing\n\n1. Dry the bowls\n2. Fire them at 1 240 °C";
const planned = (status: "active" | "completed" = "active"): FakeThread => {
  const base = threadAsking([]);
  return {
    ...base,
    plans: [
      {
        id: PlanId.make("plan"),
        threadId: ASKER,
        runId: null,
        nodeId: NodeId.make("plan-node"),
        kind: "proposed_plan",
        status,
        markdown: PLAN,
      },
    ],
    items: [
      ...base.items,
      {
        ...itemBase("plan", 1),
        type: "proposed_plan",
        planId: PlanId.make("plan"),
        markdown: PLAN,
        streaming: false,
      } as OrchestrationV2TurnItem,
    ],
  };
};

it("accepts a plan with one message, once nothing else is written", async () => {
  await using _app = await open([planned()]);
  await expect.element(card()).toHaveAccessibleName("Does this plan suit you?");
  const editor = page.getByTestId("composer-editor");
  await button("Correct").click();
  await expect.element(editor).toHaveFocus();
  await userEvent.keyboard("Cooler");
  await expect.element(button("Accept the plan")).toBeDisabled();
  await userEvent.keyboard("{Backspace>6/}");
  await expect.element(button("Accept the plan")).toBeEnabled();
  settle();
  await button("Accept the plan").dblClick();
  const sent = () => dispatchedCommands().filter((command) => command.type === "message.dispatch");
  // The server refuses it if that plan was accepted or replaced meanwhile.
  await expect.poll(sent).toMatchObject([
    {
      text: "The plan suits me. Go ahead.",
      sourcePlanRef: { threadId: ASKER, planId: "plan" },
    },
  ]);
});

it("accepts again, with a plain message, a plan brought back by editing the first yes", async () => {
  // "Edit from here" removes the message, and leaves the plan accepted.
  await using _app = await open([planned("completed")]);
  await expect.element(card()).toHaveAccessibleName("Does this plan suit you?");
  settle();
  await button("Accept the plan").click();
  const sent = () => dispatchedCommands().filter((command) => command.type === "message.dispatch");
  await expect.poll(sent).toMatchObject([{ text: "The plan suits me. Go ahead." }]);
  expect(sent()[0]).not.toHaveProperty("sourcePlanRef");
});

const subAgentAsking = (): FakeThread => {
  const child = ThreadId.make("poster-helper");
  const asks = threadAsking([approval("print", 1, { prompt: "lpstat -p" })], child);
  const { botId: _botId, ...shell }: NonNullable<FakeThread["shell"]> = asks.shell ?? {};
  return {
    ...asks,
    title: "Printer search",
    providerSubagentOf: ASKER,
    // Started by Yunoo for the agent, and at work: it asks for itself. One of the provider's own
    // asks in its parent.
    shell: { ...shell, creationSource: "mcp", status: "running" },
  };
};

it("asks for a sub-agent in the same card, in its own name", async () => {
  await using _app = await open([threadAsking([]), subAgentAsking()]);
  await expect.element(card()).toMatchTextContent("“Printer search” wants to run a command");
  await expect.element(card()).toMatchTextContent("Léa gave this part to a sub-agent.");
  settle();
  await button("Allow").click();
  await expect.poll(answers).toMatchObject([{ requestId: "print", decision: "accept" }]);
});

it("shows a sub-agent's request while the thread's question waits", async () => {
  await using _app = await open([threadAsking([GLAZE]), subAgentAsking()]);
  await expect.element(glazeCard()).toBeVisible();
  await expect.element(card()).toMatchTextContent("“Printer search” wants to run a command");
});
