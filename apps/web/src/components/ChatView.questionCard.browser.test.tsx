import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  BotMessageId,
  botMailThreadMessageId,
  MessageId,
  NodeId,
  type OrchestrationV2Command,
  type OrchestrationV2TurnItem,
  QUESTION_ALREADY_ANSWERED_MESSAGE,
  QUESTION_NO_LONGER_OPEN_MESSAGE,
  RuntimeRequestId,
  TurnItemId,
  ThreadId,
} from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { expandBotWait } from "~/botWaitPanelStore";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/index.css";
import { useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useAttachmentUploadStore } from "~/lib/attachmentUploadQueue";
import { getRouter } from "~/router";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import { ASKER, LEA, pendingRequest, serveBotTeam } from "../../test/botTeam";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  installFakeEnvironment,
  rejectPendingCommand,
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

/** Holds the check of an answer's files, while set. */
let filesChecked: Promise<void> | undefined;
vi.mock(import("~/lib/attachmentUploadQueue"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    refreshExpiredAttachmentUploads: (input) =>
      filesChecked ?? actual.refreshExpiredAttachmentUploads(input),
  };
});

vi.mock("~/hooks/useNewDesign", () => ({ isNewDesign: () => true, useNewDesign: () => true }));

// A request takes no press as it opens: moved on, the clock says that this is over.
let ahead = 0;
const realNow = performance.now.bind(performance);
vi.spyOn(performance, "now").mockImplementation(() => realNow() + ahead);
const settle = () => {
  ahead += 1_000;
};

type Questions = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>["questions"];

const GLAZE: Questions = [
  {
    id: "color",
    header: "Glaze",
    question: "Which glaze for the bowls?",
    options: [
      { label: "Celadon", description: "Pale green" },
      { label: "Tenmoku", description: "Dark brown" },
    ],
  },
];
const PAPER: Questions = [
  { id: "paper", header: "Paper", question: "Should the paper count in the price?", options: [] },
];

type Team = ReturnType<typeof serveBotTeam>;
type Options = NonNullable<Parameters<typeof installFakeEnvironment>[1]>;

async function openApp(
  threads: ReadonlyArray<FakeThread>,
  options: Options = {},
  opened: string = ASKER,
) {
  await page.viewport(1440, 900);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    newDesignEnabled: true,
  });
  const cleanup = new AsyncDisposableStack();
  cleanup.use(installFakeEnvironment(threads, { acceptCommands: true, ...options }));
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${opened}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  return {
    path: () => router.state.location.pathname,
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  };
}

const at = DateTime.makeUnsafe("2027-01-04T09:01:00.000Z");
/** Léa's own thread, which asks the person, and what they answered. */
function leaAsks(
  id: string,
  questions: Questions,
  answers?: Readonly<Record<string, string>>,
): FakeThread {
  const base = threadWithHistory(ASKER, 1);
  const requestId = RuntimeRequestId.make(id);
  return {
    ...base,
    title: "The bowls",
    shell: {
      botId: LEA.id,
      pendingRuntimeRequest: answers === undefined ? pendingRequest("user_input", id) : null,
    },
    runtimeRequests: [
      {
        id: requestId,
        nodeId: NodeId.make(`${id}-node`),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: answers === undefined ? "pending" : "resolved",
        responseCapability: { type: "message" },
        createdAt: at,
        resolvedAt: answers === undefined ? null : at,
        ...(answers === undefined ? {} : { answers }),
      },
    ],
    items: [
      ...base.items,
      {
        ...base.items.at(-1)!,
        id: TurnItemId.make(id),
        ordinal: 20,
        startedAt: at,
        completedAt: at,
        updatedAt: at,
        type: "user_input_request",
        requestId,
        questions,
      } as OrchestrationV2TurnItem,
    ],
  };
}

/** The question of Léa's own thread closes without an answer: a Stop, or the cross of another device. */
function withoutAnswer(thread: FakeThread, status: "cancelled" | "resolved"): FakeThread {
  return {
    ...thread,
    shell: { ...thread.shell, pendingRuntimeRequest: null },
    runtimeRequests: thread.runtimeRequests!.map((request) => ({
      ...request,
      status,
      resolvedAt: at,
    })),
  };
}

/** Léa waits for three bots, in a thread whose panel nobody collapsed. */
function askedTeam(history = 1): Team {
  expandBotWait({ environmentId: ENVIRONMENT_ID, threadId: ASKER });
  const team = serveBotTeam({ history });
  team.ask({ felix: "Which size?", nour: "Write the headline", ines: "Find a printer" });
  team.say("said", "I asked the team.");
  return team;
}

const card = (asks: string) => page.getByRole("region", { name: asks });
const glazeCard = () => card("Léa asks: Which glaze for the bowls?");
const composer = () => page.getByTestId("composer-editor");
const panel = () => page.getByRole("region", { name: "Waiting for bots" });
const answers = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "runtime-request.respond"
      ? [{ threadId: command.threadId, requestId: command.requestId, answers: command.answers }]
      : [],
  );
const messagesSent = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "message.dispatch" ? [command.text] : [],
  );
const holdCommand = (command: OrchestrationV2Command) => command.type === "runtime-request.respond";

it("asks in the conversation, sends one answer, then keeps it on one line", async () => {
  serveBotTeam();
  await using _app = await openApp([leaAsks("glaze", GLAZE)]);
  await expect.element(glazeCard()).toMatchTextContent("Léa is waiting for your answer");
  expect(page.getByText("Which glaze for the bowls?").elements()).toHaveLength(1);
  // As it opens, a press was meant for something else.
  ahead -= 60_000;
  await glazeCard()
    .getByRole("button", { name: /Tenmoku/ })
    .click();
  expect(answers()).toEqual([]);
  ahead += 60_000;
  settle();
  await glazeCard()
    .getByRole("button", { name: /Tenmoku/ })
    .dblClick();
  await expect
    .poll(answers)
    .toEqual([{ threadId: ASKER, requestId: "glaze", answers: { color: "Tenmoku" } }]);

  updateThreads([leaAsks("glaze", GLAZE, { color: "Tenmoku" })]);
  const line = page.getByRole("button", { name: /^You answered Léa: Tenmoku/ });
  await expect.element(line).toBeVisible();
  await expect.element(glazeCard()).not.toBeInTheDocument();
  await line.click();
  await expect.element(page.getByText("Which glaze for the bowls?")).toBeVisible();
  expect(answers()).toHaveLength(1);
});

it("leaves the message field to messages while a question waits", async () => {
  serveBotTeam();
  await using _app = await openApp([leaAsks("write", GLAZE)]);
  await expect.element(glazeCard()).toBeVisible();
  settle();
  await composer().click();
  // A digit is typed there, as it is anywhere but on the card.
  await userEvent.keyboard("2 kilns are free{Enter}");
  await expect.poll(messagesSent).toEqual(["2 kilns are free"]);
  expect(answers()).toEqual([]);
  await expect.element(glazeCard()).toBeVisible();

  await glazeCard().getByText("Léa is waiting for your answer").click();
  await userEvent.keyboard("1");
  await expect.poll(answers).toMatchObject([{ answers: { color: "Celadon" } }]);
});

it("keeps a written answer that did not go through, and sends it again", async () => {
  serveBotTeam();
  await using _app = await openApp([leaAsks("failed", GLAZE)], { holdCommand });
  const field = glazeCard().getByRole("textbox", { name: "Another answer, for Léa" });
  await field.click();
  settle();
  await userEvent.keyboard("Ash glaze{Enter}");
  await expect.poll(answers).toMatchObject([{ answers: { color: "Ash glaze" } }]);
  await rejectPendingCommand("The provider is gone.");
  await expect.element(glazeCard().getByRole("alert")).toMatchTextContent("The provider is gone.");
  await expect.element(field).toHaveValue("Ash glaze");
  await expect.element(field).toHaveFocus();
  settle();
  await userEvent.keyboard("{Enter}");
  await expect.poll(answers).toHaveLength(2);
  expect(messagesSent()).toEqual([]);
  // Left on its way, it would hold back the answers of the next tests.
  await rejectPendingCommand("The provider is gone.");
});

it("says that a question was answered elsewhere, and keeps the text begun", async () => {
  serveBotTeam();
  await using _app = await openApp([leaAsks("elsewhere", GLAZE)], { holdCommand });
  await glazeCard().getByRole("textbox").click();
  settle();
  await userEvent.keyboard("Ash glaze{Enter}");
  await expect.poll(answers).toHaveLength(1);
  await rejectPendingCommand(QUESTION_ALREADY_ANSWERED_MESSAGE);
  updateThreads([leaAsks("elsewhere", GLAZE, { color: "Celadon" })]);
  await expect
    .element(page.getByRole("button", { name: /^Already answered Léa: Celadon/ }))
    .toBeVisible();
  await expect.element(page.getByText("Your text did not leave:")).toBeVisible();
  await expect.element(page.getByText("Ash glaze")).toBeVisible();
  await page.getByRole("button", { name: "Erase", exact: true }).click();
  await expect.element(page.getByText("Ash glaze")).not.toBeInTheDocument();
});

it.each([
  ["cancelled", "the refusal", "Ash glaze one"],
  ["cancelled", "the closing", "Ash glaze two"],
  ["resolved", "the refusal", "Ash glaze three"],
  ["resolved", "the closing", "Ash glaze four"],
] as const)(
  "gives a text back to the message field when its question is %s, %s first",
  async (status, first, text) => {
    serveBotTeam();
    const asked = leaAsks(`closed-${status}-${first}`, GLAZE);
    await using _app = await openApp([asked], { holdCommand });
    await glazeCard().getByRole("textbox").click();
    settle();
    await userEvent.keyboard(`${text}{Enter}`);
    await expect.poll(answers).toHaveLength(1);
    const closes = () => updateThreads([withoutAnswer(asked, status)]);
    if (first === "the closing") {
      closes();
      await expect.element(glazeCard()).not.toBeInTheDocument();
    }
    await rejectPendingCommand(QUESTION_NO_LONGER_OPEN_MESSAGE);
    if (first === "the refusal") closes();
    await expect.element(glazeCard()).not.toBeInTheDocument();
    await expect.element(composer()).toHaveTextContent(text);
    // Once, and as a message to send or not.
    expect(composer().element().textContent?.split(text)).toHaveLength(2);
    expect(messagesSent()).toEqual([]);
    await composer().fill("");
  },
);

it.each([
  ["the refusal", "Ash glaze five"],
  ["the closing", "Ash glaze six"],
] as const)(
  "keeps a text on a line when a waited bot's question closes, %s first",
  async (first, text) => {
    const team = askedTeam();
    await using _app = await openApp(team.threads(), { holdCommand });
    team.botAsks("nour", `gone-${first}`, GLAZE);
    const nour = card("Nour asks: Which glaze for the bowls?");
    await nour.getByRole("textbox").click();
    settle();
    await userEvent.keyboard(`${text}{Enter}`);
    await expect.poll(answers).toHaveLength(1);
    const closes = () => team.botAsks("nour", `gone-${first}`, null);
    if (first === "the closing") {
      closes();
      await expect.element(nour).not.toBeInTheDocument();
    }
    await rejectPendingCommand(QUESTION_NO_LONGER_OPEN_MESSAGE);
    if (first === "the refusal") closes();
    await expect.element(nour).not.toBeInTheDocument();
    const line = page.getByRole("button", { name: /^Nour no longer waits for your answer/ });
    await expect.element(line).toBeVisible();
    await expect.element(page.getByText(text)).toBeVisible();
    // It was meant for Nour, not for Léa.
    await expect.element(composer()).not.toHaveTextContent(text);
    await page.getByRole("button", { name: "Erase", exact: true }).click();
    await expect.element(page.getByText(text)).not.toBeInTheDocument();
    await expect.element(line).not.toBeInTheDocument();
  },
);

it.each([
  ["another device answers", "Ash glaze seven"],
  ["the question is stopped", "Ash glaze eight"],
] as const)("keeps a text once when %s while its file is checked", async (how, text) => {
  const checked = Promise.withResolvers<void>();
  filesChecked = checked.promise;
  serveBotTeam();
  const asked = leaAsks(`checked-${text}`, GLAZE);
  await using _app = await openApp([asked]);
  await glazeCard().getByRole("textbox").fill(text);
  await userEvent.upload(
    glazeCard().element().querySelector<HTMLInputElement>("input[type=file]")!,
    new File(["ash"], "glaze.txt", { type: "text/plain" }),
  );
  await expect.element(glazeCard().getByText("glaze.txt")).toBeVisible();
  const file = Object.values(useComposerDraftStore.getState().draftsByThreadKey)
    .flatMap(({ files }) => files)
    .find(({ name }) => name === "glaze.txt")!;
  // Nothing here takes the upload.
  useAttachmentUploadStore.setState({
    uploadsByImageId: {
      [file.id]: { status: "ready", environmentId: ENVIRONMENT_ID, attachmentId: "glaze" },
    },
  });
  settle();
  await glazeCard().getByRole("button", { name: "Send" }).click();
  const answered = how === "another device answers";
  updateThreads([
    answered
      ? leaAsks(`checked-${text}`, GLAZE, { color: "Celadon" })
      : withoutAnswer(asked, "cancelled"),
  ]);
  await expect.element(glazeCard()).not.toBeInTheDocument();
  checked.resolve();
  filesChecked = undefined;
  if (answered) {
    await expect.element(page.getByText("Your text did not leave:")).toBeVisible();
    await expect.element(page.getByText(text)).toBeVisible();
    await page.getByRole("button", { name: "Erase", exact: true }).click();
  } else {
    await expect.element(composer()).toHaveTextContent(text);
    await expect.element(page.getByText("Your text did not leave:")).not.toBeInTheDocument();
    await composer().fill("");
  }
  expect(answers()).toEqual([]);
});

it("keeps what was begun, with its file, when a waited bot asks no more", async () => {
  const team = askedTeam();
  await using _app = await openApp(team.threads());
  team.botAsks("nour", "begun", GLAZE);
  const nour = card("Nour asks: Which glaze for the bowls?");
  await nour.getByRole("textbox").fill("Like this one");
  await userEvent.upload(
    nour.element().querySelector<HTMLInputElement>("input[type=file]")!,
    new File(["ash"], "glaze.txt", { type: "text/plain" }),
  );
  await expect.element(nour.getByText("glaze.txt")).toBeVisible();
  team.botAsks("nour", "begun", null);
  await expect.element(nour).not.toBeInTheDocument();
  await expect.element(page.getByText("Like this one")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Download glaze.txt" })).toBeVisible();
  await page.getByRole("button", { name: "Erase", exact: true }).click();
  await expect.element(page.getByText("glaze.txt")).not.toBeInTheDocument();
});

it("says that a waited bot's question was dismissed, not answered", async () => {
  const team = askedTeam();
  await using _app = await openApp(team.threads());
  team.botAsks("nour", "crossed", GLAZE);
  await expect.element(card("Nour asks: Which glaze for the bowls?")).toBeVisible();
  team.botAnswered("nour", "crossed", null);
  await expect.element(page.getByText("Nour's question was dismissed")).toBeVisible();
  await expect.element(page.getByText(/You answered/)).not.toBeInTheDocument();
});

it("says nothing was lost when one text among several answers did leave", async () => {
  serveBotTeam();
  const asked: Questions = [...GLAZE, ...PAPER];
  await using _app = await openApp([leaAsks("left", asked)], { holdCommand });
  settle();
  await glazeCard()
    .getByRole("button", { name: /Celadon/ })
    .click();
  await glazeCard().getByRole("button", { name: "Next question" }).click();
  await card("Léa asks: Should the paper count in the price?").getByRole("textbox").click();
  settle();
  await userEvent.keyboard("Yes{Enter}");
  await expect.poll(answers).toHaveLength(1);
  // The word that the first one arrived was lost, and the second one is refused.
  await rejectPendingCommand(QUESTION_ALREADY_ANSWERED_MESSAGE);
  updateThreads([leaAsks("left", asked, { color: "Celadon", paper: "Yes" })]);
  await expect.element(page.getByRole("button", { name: /Léa: Celadon · Yes/ })).toBeVisible();
  await expect.element(page.getByText("Your text did not leave:")).not.toBeInTheDocument();
});

it("goes through several questions in one card, and sends them together", async () => {
  serveBotTeam();
  await using _app = await openApp([leaAsks("several", [...GLAZE, ...PAPER])]);
  await expect.element(glazeCard()).toMatchTextContent("1 of 2");
  settle();
  await glazeCard()
    .getByRole("button", { name: /Celadon/ })
    .click();
  await glazeCard().getByRole("button", { name: "Next question" }).click();
  const second = card("Léa asks: Should the paper count in the price?");
  await expect.element(second).toMatchTextContent("2 of 2");
  expect(answers()).toEqual([]);
  await second.getByRole("textbox", { name: "Your answer, for Léa" }).click();
  settle();
  await userEvent.keyboard("Yes{Enter}");
  await expect.poll(answers).toMatchObject([{ answers: { color: "Celadon", paper: "Yes" } }]);
});

it("answers a waited bot from the conversation, one question open at a time", async () => {
  const team = askedTeam();
  await using _app = await openApp(team.threads());
  team.botAsks("nour", "tone", GLAZE);
  team.botAsks("felix", "size", PAPER);
  const nour = card("Nour asks: Which glaze for the bowls?");
  const felix = card("Félix asks: Should the paper count in the price?");
  await expect.element(nour).toBeVisible();
  await expect.element(felix).not.toBeInTheDocument();
  // The panel says who is waited for, and nothing of what they ask.
  await expect.element(panel()).toMatchTextContent("I'm waiting for Félix, Nour, and Inès");
  await expect.element(panel()).not.toMatchTextContent("Which glaze");
  settle();
  await page.getByRole("button", { name: /^Félix is also waiting for your answer/ }).click();
  await expect.element(felix).toBeVisible();
  await expect.element(felix.getByRole("textbox")).toHaveFocus();
  await expect.element(nour).not.toBeInTheDocument();
  settle();
  await userEvent.keyboard("Yes{Enter}");
  await expect
    .poll(answers)
    .toEqual([{ threadId: "task-felix", requestId: "size", answers: { paper: "Yes" } }]);
  team.botAnswered("felix", "size", { paper: "Yes" });
  await expect
    .element(page.getByRole("button", { name: /^You answered Félix: Yes/ }))
    .toHaveFocus();
  await expect.element(nour).toBeVisible();
  team.botAnswered("nour", "tone", { color: "Celadon" }, true);
  await expect
    .element(page.getByRole("button", { name: /^An agent answered Nour: Celadon/ }))
    .toBeVisible();
});

it("never gives an approval from the conversation: it opens the task", async () => {
  const team = askedTeam();
  await using app = await openApp(team.threads());
  team.botAsksToRun("ines", "print", "lp poster.pdf", "The file is ready.");
  const ines = card("Inès asks for an approval");
  await expect.element(ines).toMatchTextContent("lp poster.pdf");
  const buttons = ines
    .getByRole("button")
    .elements()
    .map((entry) => entry.textContent);
  expect(buttons).toEqual(["Open Inès's task"]);
  await ines.getByText("The file is ready.").click();
  await userEvent.keyboard("1");
  await ines.getByRole("button", { name: "Open Inès's task" }).click();
  await expect.poll(app.path).toContain("task-ines");
  expect(answers()).toEqual([]);
});

it("leads back to a question that is out of sight, with the cursor in it", async () => {
  const team = askedTeam(20);
  await using _app = await openApp(team.threads());
  team.botAsks("nour", "far", GLAZE);
  const nour = card("Nour asks: Which glaze for the bowls?");
  await expect.element(nour).toBeInViewport();
  const back = page.getByRole("button", { name: /^Nour is waiting for your answer/ });
  await expect.element(back).not.toBeInTheDocument();
  const list = document.querySelector<HTMLElement>(".messages-timeline-scroll")!;
  list.dispatchEvent(new WheelEvent("wheel", { deltaY: -2_000, bubbles: true }));
  list.scrollTop = 0;
  await expect.element(back).toMatchTextContent("See the question");
  await back.click();
  await expect.element(nour).toBeInViewport();
  await expect.element(nour.getByRole("textbox")).toHaveFocus();
  await expect.element(back).not.toBeInTheDocument();
});

it("keeps room for a question over a terminal that takes the rest of the window", async () => {
  serveBotTeam();
  const ref = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make(ASKER));
  const terminal = useTerminalUiStateStore.getState();
  await using _app = await openApp([leaAsks("terminal", GLAZE)]);
  await expect.element(glazeCard()).toBeVisible();
  using cleanup = new DisposableStack();
  cleanup.defer(() => terminal.setTerminalOpen(ref, false));
  terminal.setTerminalHeight(ref, 5_000);
  terminal.setTerminalOpen(ref, true);
  const room = () => {
    const field = document.querySelector("[data-chat-composer-stack]")!.getBoundingClientRect();
    const conversation = page.getByRole("region", { name: "Conversation", exact: true }).element();
    return Math.round(field.top - conversation.getBoundingClientRect().top);
  };
  const drawer = () =>
    document.querySelector<HTMLElement>("[data-thread-terminal-drawer]")?.offsetHeight;
  await expect.poll(drawer).toBeGreaterThan(200);
  await expect.poll(room).toBeGreaterThan(200);
  settle();
  await glazeCard()
    .getByRole("button", { name: /Celadon/ })
    .click();
  await expect.poll(answers).toMatchObject([{ answers: { color: "Celadon" } }]);
});

it("moves nothing that is read further up, as a question comes and is answered", async () => {
  const team = askedTeam(12);
  await using _app = await openApp(team.threads());
  await expect.element(page.getByText("I asked the team.")).toBeVisible();
  const read = page.getByText("Answer 2 for poster.");
  const top = () => Math.round(read.element().getBoundingClientRect().top);
  const resting = async () => {
    let before = Number.NaN;
    await expect
      .poll(() => {
        const still = top() === before;
        before = top();
        return still;
      })
      .toBe(true);
    return before;
  };
  // The list draws only what is near the screen, and first settles where it was last left.
  const list = document.querySelector<HTMLElement>(".messages-timeline-scroll")!;
  await expect
    .poll(() => {
      list.dispatchEvent(new WheelEvent("wheel", { deltaY: -2_000, bubbles: true }));
      list.scrollTop = 0;
      return read.elements().length;
    })
    .toBe(1);
  read.element().scrollIntoView({ block: "center" });
  await userEvent.wheel(read, { delta: { y: -40 } });
  const before = await resting();
  team.botAsks("nour", "above", GLAZE);
  const back = page.getByRole("button", { name: /^Nour is waiting for your answer/ });
  await expect.element(back).toBeVisible();
  expect(await resting()).toBe(before);
  team.botAnswered("nour", "above", { color: "Celadon" });
  await expect.element(back).not.toBeInTheDocument();
  expect(await resting()).toBe(before);
});

it("says whom a bot asks when it is not the person", async () => {
  const team = askedTeam();
  const mail = MessageId.make(botMailThreadMessageId(BotMessageId.make("ask-felix")));
  const threads = team.threads().map((thread) =>
    thread.id === "task-felix"
      ? {
          ...thread,
          items: thread.items.map((item) =>
            item.type === "user_message" ? { ...item, messageId: mail } : item,
          ),
        }
      : thread,
  );
  await using _app = await openApp(threads, {}, "task-felix");
  const asked = card("Léa asks Félix");
  await expect.element(asked).toMatchTextContent("Which size?");
  await expect
    .element(asked)
    .toMatchTextContent("Félix will answer. There is nothing for you to do.");
  await expect.element(asked.getByRole("textbox")).not.toBeInTheDocument();
  // A task that stopped answers nothing any more.
  team.change("felix", { status: "failed", activeRunId: null, activityRunStatus: null });
  await expect.element(asked).not.toMatchTextContent("Félix will answer.");
});
