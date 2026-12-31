import { createMemoryHistory } from "@tanstack/react-router";
import {
  type BotSilentTaskInput,
  BotSilentTaskError,
  type OrchestrationV2Command,
  type OrchestrationV2UserInputQuestion,
  QUESTION_ALREADY_ANSWERED_MESSAGE,
  WS_METHODS,
} from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { expandBotWait } from "~/botWaitPanelStore";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { ASKER, holdInbox, pendingRequest, serveBotTeam } from "../../test/botTeam";
import {
  answerRpc,
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  rejectPendingCommand,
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

const POSTERS = {
  felix: "Which size should the poster be?",
  nour: "Write the headline",
  marin: "Find a printer",
};
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** A question whose answers say nothing more than their label. */
const yesOrNo = (question: string): ReadonlyArray<OrchestrationV2UserInputQuestion> => [
  {
    id: "q1",
    header: "Question",
    question,
    options: [
      { label: "Yes", description: "Yes" },
      { label: "No", description: "No" },
    ],
  },
];

type Team = ReturnType<typeof serveBotTeam>;
type Options = NonNullable<Parameters<typeof installFakeEnvironment>[1]>;

async function openApp(
  team: Team,
  { screen = DESKTOP, ...options }: Options & { readonly screen?: typeof DESKTOP } = {},
) {
  await page.viewport(screen.width, screen.height);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const cleanup = new AsyncDisposableStack();
  cleanup.use(installFakeEnvironment(team.threads(), { acceptCommands: true, ...options }));
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${ASKER}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(page.getByText("I asked the team.")).toBeVisible();
  return {
    path: () => router.state.location.pathname,
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  };
}

/** Léa asked three bots, in a thread whose panel nobody collapsed. */
function askedTeam(history = 1): Team {
  expandBotWait({ environmentId: ENVIRONMENT_ID, threadId: ASKER });
  const team = serveBotTeam({ history });
  team.ask(POSTERS);
  team.say("said", "I asked the team.");
  return team;
}

const panel = () => page.getByRole("region", { name: "Waiting for bots" });
const header = () => panel().getByRole("button").first();
const button = (name: string) => panel().getByRole("button", { name, exact: true });
const names = () =>
  [...panel().element().querySelectorAll("li")].map((row) =>
    ["Félix", "Nour", "Marin"].find((name) => row.textContent.includes(name)),
  );
const answers = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "runtime-request.respond"
      ? [{ threadId: command.threadId, requestId: command.requestId, answers: command.answers }]
      : [],
  );
/** A click counts once what it is on has stood there for a moment: this lets that moment pass. */
let ahead = 0;
const now = performance.now.bind(performance);
let held: number | null = null;
vi.spyOn(performance, "now").mockImplementation(() => (held ?? now()) + ahead);
const settle = () => {
  ahead += 1_000;
};
/** Keeps that moment from passing by itself, however slow the machine is. */
const holdClock = () => {
  held = now();
  return {
    [Symbol.dispose]: () => {
      held = null;
    },
  };
};
const top = (text: string) =>
  Math.round(page.getByText(text).element().getBoundingClientRect().top);
/** Where a text of the conversation stands once it stopped moving. */
async function restingTop(text: string) {
  let before = Number.NaN;
  await expect
    .poll(() => {
      const still = top(text) === before;
      before = top(text);
      return still;
    })
    .toBe(true);
  return before;
}

/** Records what the app asks about silent tasks, answered by `reply`. */
const silentTasks = (reply: () => Effect.Effect<void, BotSilentTaskError> = () => Effect.void) => {
  const asked: BotSilentTaskInput[] = [];
  const served = answerRpc(WS_METHODS.botsHandleSilentTask, (input: BotSilentTaskInput) => {
    asked.push(input);
    return reply();
  });
  return { asked, [Symbol.dispose]: () => served[Symbol.dispose]() };
};

// On a phone, a question is answered on its row; on a computer, on its card in the conversation.

it("puts a blocked bot first and sends the answer to its task, once", async () => {
  const team = askedTeam();
  await using _app = await openApp(team, { screen: PHONE });
  await expect.element(panel()).toBeVisible();
  await header().click();
  await expect.element(header()).toHaveAttribute("aria-expanded", "false");

  team.botAsks("marin", "r1", yesOrNo("Should the paper count in the price?"));
  await expect.element(header().getByText("Marin needs you")).toBeVisible();
  await expect.element(header()).toHaveAttribute("aria-expanded", "true");
  await expect.element(panel().getByText("Should the paper count in the price?")).toBeVisible();
  expect(names()).toEqual(["Marin", "Félix", "Nour"]);

  settle();
  await button("Yes").dblClick();
  await vi.waitFor(() => expect(answers()).toHaveLength(1));
  expect(answers()).toEqual([{ threadId: "task-marin", requestId: "r1", answers: { q1: "Yes" } }]);
  await expect.element(button("No")).toBeDisabled();
  team.botAsks("marin", "r1", null);
  await expect.element(panel().getByText("Should the paper count")).not.toBeInTheDocument();
  // Nobody needs the person any more: the panel they had collapsed is so again.
  await expect.element(header().getByText("3 replies expected")).toBeVisible();
  expect(answers()).toHaveLength(1);
});

it("does not take a click meant for the question that just left for the next one", async () => {
  const team = askedTeam();
  await using _app = await openApp(team, { screen: PHONE });
  await expect.element(panel()).toBeVisible();
  team.botAsks("marin", "r2", yesOrNo("Should the paper count in the price?"));
  await expect.element(button("Yes")).toBeVisible();
  // Félix, asked first, comes under Marin: the question on screen keeps its place.
  team.botAsks("felix", "r2-next", yesOrNo("Print on both sides?"));
  await expect.element(panel().getByText("Print on both sides?")).toBeVisible();
  expect(names()).toEqual(["Marin", "Félix", "Nour"]);
  settle();

  {
    using _held = holdClock();
    team.botAsks("marin", "r2", null);
    await expect.element(panel().getByText("Should the paper count")).not.toBeInTheDocument();
    (button("Yes").element() as HTMLElement).click();
  }
  settle();
  expect(answers()).toEqual([]);
  await button("Yes").click();
  await vi.waitFor(() =>
    expect(answers()).toEqual([
      { threadId: "task-felix", requestId: "r2-next", answers: { q1: "Yes" } },
    ]),
  );
});

it("sends an answer written on the row, and keeps it when it did not go through", async () => {
  const team = askedTeam();
  const holdCommand = (command: OrchestrationV2Command) =>
    command.type === "runtime-request.respond";
  await using _app = await openApp(team, { screen: PHONE, holdCommand });
  team.botAsks("marin", "r3", yesOrNo("Should the paper count in the price?"));
  await expect.element(button("Another answer")).toBeVisible();
  const height = panel().element().getBoundingClientRect().height;
  await button("Another answer").click();
  const field = panel().getByRole("textbox", { name: "Your answer for Marin" });
  await expect.element(field).toHaveFocus();
  expect(panel().element().getBoundingClientRect().height).toBe(height);
  settle();
  await userEvent.keyboard("Only for the large one{Enter}");
  await vi.waitFor(() => expect(answers()).toHaveLength(1));
  await rejectPendingCommand("The provider is gone.");
  await expect.element(panel().getByRole("alert")).toBeVisible();
  await expect.element(field).toHaveValue("Only for the large one");
  // Enter never sends the message of the thread itself.
  expect(dispatchedCommands().some(({ type }) => type === "message.dispatch")).toBe(false);
});

it("says that a question was answered elsewhere, and sends nothing more", async () => {
  const team = askedTeam();
  const holdCommand = (command: OrchestrationV2Command) =>
    command.type === "runtime-request.respond";
  await using _app = await openApp(team, { screen: PHONE, holdCommand });
  team.botAsks("marin", "r4", yesOrNo("Should the paper count in the price?"));
  await expect.element(button("Yes")).toBeVisible();
  settle();
  await button("Yes").click();
  await vi.waitFor(() => expect(answers()).toHaveLength(1));
  await rejectPendingCommand(QUESTION_ALREADY_ANSWERED_MESSAGE);
  await expect.element(page.getByText("This question has already been answered.")).toBeVisible();
  await expect.element(button("Yes")).toBeDisabled();
});

it("goes through several questions, with what each answer means", async () => {
  const team = askedTeam();
  await using _app = await openApp(team, { screen: PHONE });
  team.botAsks("marin", "r5", [
    {
      id: "size",
      header: "Size",
      question: "Which size?",
      options: [
        { label: "A3", description: "Fits the window" },
        { label: "A2", description: "Seen from the street" },
      ],
    },
    {
      id: "places",
      header: "Places",
      question: "Where should they hang?",
      multiSelect: true,
      options: [
        { label: "Library", description: "Library" },
        { label: "Station", description: "Station" },
      ],
    },
  ]);
  await expect.element(panel().getByText("Seen from the street")).toBeVisible();
  settle();
  await panel().getByRole("button", { name: /^A2/ }).click();
  await expect.element(panel().getByText("Where should they hang?")).toBeVisible();
  expect(answers()).toEqual([]);
  settle();
  await panel().getByRole("button", { name: "Library" }).click();
  settle();
  await panel().getByRole("button", { name: "Station" }).click();
  settle();
  await button("Send answer").click();
  await vi.waitFor(() =>
    expect(answers()).toEqual([
      {
        threadId: "task-marin",
        requestId: "r5",
        answers: { size: "A2", places: ["Library", "Station"] },
      },
    ]),
  );
});

it("takes a double click on a written answer for that question only", async () => {
  const team = askedTeam();
  await using _app = await openApp(team, { screen: PHONE });
  team.botAsks("marin", "r7", [
    { id: "title", header: "Title", question: "Which title?", options: [] },
    ...yesOrNo("Should the paper count in the price?"),
  ]);
  const field = panel().getByRole("textbox", { name: "Your answer for Marin" });
  await field.fill("Open day");
  settle();
  const yes = button("Yes");
  {
    using _held = holdClock();
    await button("Next question").click();
    await expect.element(yes).toBeVisible();
    await yes.click();
    expect(answers()).toEqual([]);
  }
  settle();
  await yes.click();
  await vi.waitFor(() =>
    expect(answers()).toMatchObject([{ requestId: "r7", answers: { title: "Open day" } }]),
  );
});

it("never answers an approval from the panel: it opens the task that shows it all", async () => {
  const team = askedTeam();
  await using app = await openApp(team);
  team.change("marin", { pendingRuntimeRequest: pendingRequest("command", "r6") });
  await expect.element(panel().getByText("Waits for your approval")).toBeVisible();
  const buttons = [...panel().element().querySelectorAll("li button")];
  expect(buttons.map((entry) => entry.textContent).filter(Boolean)).toEqual(["Open Marin's task"]);
  await button("Open Marin's task").click();
  await vi.waitFor(() => expect(app.path()).toBe(`/${ENVIRONMENT_ID}/task-marin`));
});

it("says a bot stopped responding, without opening the panel, and relaunches it once", async () => {
  const team = askedTeam();
  using silent = silentTasks();
  await using _app = await openApp(team);
  await expect.element(panel()).toBeVisible();
  await header().click();
  const silentSince = team.silent("felix", 12);
  await expect.element(header().getByText("Félix stopped responding")).toBeVisible();
  await expect.element(header()).toHaveAttribute("aria-expanded", "false");

  await header().click();
  await expect.element(panel().getByText(/^No news for 1[12] min$/)).toBeVisible();
  // The rows keep their place: nobody is blocked.
  expect(names()).toEqual(["Félix", "Nour", "Marin"]);
  settle();
  {
    using _held = holdClock();
    await button("Relaunch").dblClick();
  }
  await expect.element(page.getByText("Relaunching Félix")).toBeVisible();
  expect(silent.asked).toEqual([{ action: "relaunch", messageId: "ask-felix", silentSince }]);
  team.silent("felix", null);
  await expect.element(header().getByText("I'm waiting for Félix, Nour, and Marin")).toBeVisible();
});

it("goes on without a silent bot, says it is not stopped, and still shows its late reply", async () => {
  const team = askedTeam();
  using silent = silentTasks();
  await using _app = await openApp(team);
  const silentSince = team.silent("felix", 12);
  await expect.element(button("Continue without")).toBeVisible();
  settle();
  await button("Continue without").click();
  await expect
    .element(page.getByText("Félix is not stopped: a late reply will still arrive here"))
    .toBeVisible();
  expect(silent.asked).toEqual([
    {
      action: "continue-without",
      messageId: "ask-felix",
      silentSince,
      text: "Continue without Félix",
    },
  ]);
  team.goOnWithout("felix");
  await expect.element(header().getByText("I'm waiting for Nour and Marin")).toBeVisible();
  team.reply("nour", "Come and dance.");
  team.reply("marin", "The shop on the square.");
  await expect.element(panel()).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Nour and Marin replied, not Félix" }).click();
  await page.getByRole("button", { name: /^Félix did not reply/ }).click();
  await expect.element(page.getByText(/^I went on without this reply\./)).toBeVisible();
  team.reply("felix", "A3, at last.");
  await expect
    .element(page.getByRole("button", { name: "Félix, Nour, and Marin replied" }))
    .toBeVisible();
  // The line that was open now holds the reply, and is still open.
  await expect
    .element(page.getByRole("button", { name: /^Félix replies: A3, at last/ }))
    .toHaveAttribute("aria-expanded", "true");
  await expect.element(page.getByText("Written by Félix, not by you")).toBeVisible();
});

it("says so when the bot gave news just before the click", async () => {
  const team = askedTeam();
  using _silent = silentTasks(() =>
    Effect.fail(new BotSilentTaskError({ reason: "not-silent", message: "It moved." })),
  );
  await using _app = await openApp(team);
  team.silent("felix", 12);
  await expect.element(button("Relaunch")).toBeVisible();
  settle();
  await button("Relaunch").click();
  await expect.element(page.getByText("Félix has given news since")).toBeVisible();
});

it("moves nothing that is read further up", async () => {
  const team = askedTeam(12);
  await using _app = await openApp(team, { screen: PHONE });
  await expect.element(panel()).toBeVisible();
  await restingTop("I asked the team.");
  const text = "Answer 9 for poster.";
  const read = page.getByText(text).element();
  read.scrollIntoView({ block: "center" });
  await userEvent.wheel(read, { delta: { y: -40 } });
  const before = await restingTop(text);
  team.botAsks("marin", "r11", yesOrNo("Should the paper count in the price?"));
  await expect.element(button("Yes")).toBeVisible();
  expect(await restingTop(text)).toBe(before);
  await button("Another answer").click();
  expect(await restingTop(text)).toBe(before);
  await button("Back to the offered answers").click();
  settle();
  await button("Yes").click();
  await vi.waitFor(() => expect(answers()).toHaveLength(1));
  team.botAsks("marin", "r11", null);
  team.silent("felix", 12);
  await expect.element(button("Relaunch")).toBeVisible();
  expect(await restingTop(text)).toBe(before);
  // Everything a row offers is within the screen.
  for (const entry of panel().element().querySelectorAll("li button")) {
    expect(entry.getBoundingClientRect().right).toBeLessThanOrEqual(PHONE.width);
  }
});

it("collapses on the first click at 390 px, with the message field collapsed", async () => {
  const team = askedTeam();
  await using _app = await openApp(team, { screen: PHONE });
  await expect.element(header()).toHaveAttribute("aria-expanded", "true");
  const bottom = panel().element().getBoundingClientRect().bottom;
  await userEvent.click(header());
  await expect.element(header()).toHaveAttribute("aria-expanded", "false");
  // The message field did not open under the click.
  expect(Math.round(panel().element().getBoundingClientRect().bottom)).toBe(Math.round(bottom));
});

it("keeps the question's place on a reload", async () => {
  const team = askedTeam(12);
  team.botAsks("marin", "r13", yesOrNo("Should the paper count in the price?"));
  {
    await using _app = await openApp(team, { screen: PHONE });
    await expect.element(button("Yes")).toBeVisible();
    await vi.waitFor(() =>
      expect(localStorage.getItem("yunoo:bot-wait-panel:v1")).toContain(`"width":${PHONE.width}`),
    );
  }
  const release = holdInbox();
  await using _app = await openApp(team, { screen: PHONE });
  const before = await restingTop("I asked the team.");
  release();
  await expect.element(button("Yes")).toBeVisible();
  expect(await restingTop("I asked the team.")).toBe(before);
});
