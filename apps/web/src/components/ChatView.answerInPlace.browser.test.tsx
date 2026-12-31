import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotAnswerInPlaceError,
  type BotAnswerInPlaceInput,
  ThreadId,
  WS_METHODS,
} from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { useOpenFields } from "~/components/new-design/requests/useAnswerInPlace";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useAnswerSends, usePendingUserInputAnswers, useUnsentAnswerText } from "~/questionAnswers";
import { getRouter } from "~/router";
import { ASKER, serveBotTeam } from "../../test/botTeam";
import {
  answerRpc,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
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

vi.mock("~/hooks/useNewDesign", () => ({ isNewDesign: () => true, useNewDesign: () => true }));

// A request takes no press as it opens: moved on, the clock says that this is over.
let ahead = 0;
const realNow = performance.now.bind(performance);
vi.spyOn(performance, "now").mockImplementation(() => realNow() + ahead);
const settle = () => {
  ahead += 1_000;
};

type Team = ReturnType<typeof serveBotTeam>;
type Options = NonNullable<Parameters<typeof installFakeEnvironment>[1]>;

const TASK = ThreadId.make("task-felix");
const SIZE = "Which size should the poster be?";

/** Léa asked Félix, or these bots, whose tasks show her question. */
function askedFelix(asked: Readonly<Record<string, string>> = { felix: SIZE }): Team {
  // The questions of each test have the same names.
  usePendingUserInputAnswers.setState({}, true);
  useUnsentAnswerText.setState({}, true);
  useAnswerSends.setState({}, true);
  useOpenFields.setState({}, true);
  const team = serveBotTeam();
  team.ask(asked, { inTask: true });
  team.say("said", "I asked the team.");
  return team;
}

async function openApp(team: Team, opened: ThreadId, options: Options = {}) {
  await page.viewport(1440, 900);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    newDesignEnabled: true,
  });
  const cleanup = new AsyncDisposableStack();
  cleanup.use(
    installFakeEnvironment(team.threads(), {
      acceptCommands: true,
      capabilities: { botAnswerInPlace: true },
      ...options,
    }),
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${opened}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  if (opened === ASKER) {
    await expect
      .poll(() =>
        ["felix", "nour"].some(
          (bot) =>
            document.querySelector(`[data-timeline-row-id="${team.askedRow(bot)}"]`) !== null,
        ),
      )
      .toBe(true);
  }
  // The message field takes the focus as a thread opens: not in the middle of an answer.
  await expect.element(page.getByTestId("composer-editor")).toHaveFocus();
  return {
    goTo: (threadId: ThreadId) =>
      router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId },
      }),
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  };
}

/** Records the answers the app sends, each held until `settleWith` says what became of it. */
function heldAnswers() {
  const sent: BotAnswerInPlaceInput[] = [];
  const waiting: Array<(outcome: Effect.Effect<void, BotAnswerInPlaceError>) => void> = [];
  const served = answerRpc(WS_METHODS.botsAnswerInPlace, (input: BotAnswerInPlaceInput) => {
    sent.push(input);
    return Effect.callback<void, BotAnswerInPlaceError>((settled) => {
      waiting.push(settled);
    });
  });
  return {
    sent,
    settleWith: (reason: BotAnswerInPlaceError["reason"] | null, message = "") => {
      const settled = waiting.shift();
      if (settled === undefined) throw new Error("No answer on its way");
      settled(
        reason === null ? Effect.void : Effect.fail(new BotAnswerInPlaceError({ reason, message })),
      );
    },
    [Symbol.dispose]: () => served[Symbol.dispose](),
  };
}

/** Opens a line. One of the same name that a test before left open still is. */
async function openLine(name: RegExp) {
  await expect.element(line(name)).toBeVisible();
  if (line(name).element().getAttribute("aria-expanded") !== "true") await line(name).click();
}
const card = () => page.getByRole("region", { name: "Léa asks Félix" });
const line = (name: RegExp) => page.getByRole("button", { name });
const start = () => page.getByRole("button", { name: "Answer in its place" });
const field = () => page.getByRole("textbox", { name: "Your answer, for Léa" });

it("answers in place of a bot from its task, once, then keeps the answer on one line", async () => {
  using answers = heldAnswers();
  const team = askedFelix();
  await using _app = await openApp(team, TASK);
  await expect
    .element(card())
    .toMatchTextContent("Félix will answer. There is nothing for you to do.");
  // The second click of the pair does not close what the first one opened.
  await start().dblClick();
  await expect.element(field()).toHaveFocus();
  await expect
    .element(card())
    .toMatchTextContent("Léa will get your answer instead of the one from Félix.");
  await userEvent.keyboard("A3, with a white border");
  settle();
  await card().getByRole("button", { name: "Send" }).dblClick();
  await userEvent.keyboard("{Enter}");
  await expect.element(card()).toMatchTextContent("Sending");
  await expect.element(page.getByRole("button", { name: "Let Félix answer" })).toBeDisabled();
  expect(answers.sent).toEqual([{ messageId: "ask-felix", text: "A3, with a white border" }]);

  // The mail tells before the command returns.
  team.reply("felix", "A3, with a white border", false, true);
  const answered = line(/^You answered Léa in place of Félix: A3, with a white border/);
  await expect.element(answered).toBeVisible();
  answers.settleWith(null);
  await expect.element(card()).not.toBeInTheDocument();
  await expect.element(answered).toHaveAttribute("aria-expanded", "false");
  await expect.element(page.getByText("Your text did not leave:")).not.toBeInTheDocument();
  await answered.click();
  await expect.element(page.getByText("Written by Léa, not by you")).toBeVisible();
  await expect.element(page.getByText("Your answer", { exact: true })).toBeVisible();
  expect(answers.sent).toHaveLength(1);
});

it("shares one answer between the thread that asked and the task that has the question", async () => {
  using answers = heldAnswers();
  const team = askedFelix();
  await using app = await openApp(team, ASKER);
  await openLine(/^I asked Félix: Which size/);
  await start().click();
  await expect.element(field()).toHaveFocus();
  await userEvent.keyboard("A3");
  await app.goTo(TASK);
  await expect.element(card()).toBeVisible();
  await expect.element(field()).toHaveValue("A3");
  // Closed, the field gives its text back once it opens again.
  await card().getByRole("button", { name: "Let Félix answer" }).click();
  await expect.element(field()).not.toBeInTheDocument();
  await start().click();
  await expect.element(field()).toHaveValue("A3");
  await field().fill("A2");

  await app.goTo(ASKER);
  await expect.element(field()).toHaveValue("A2");
  await field().click();
  settle();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => answers.sent).toEqual([{ messageId: "ask-felix", text: "A2" }]);
  team.reply("felix", "A2", false, true);
  answers.settleWith(null);
  const answered = line(/^You answered Léa in place of Félix: A2/);
  await expect.element(answered).toHaveFocus();
  await expect.element(answered).toHaveAttribute("aria-expanded", "false");
  await answered.click();
  await expect.element(page.getByText("Written by you, in place of Félix")).toBeVisible();
  await expect.element(page.getByText(/not by you/)).not.toBeInTheDocument();

  await app.goTo(TASK);
  await expect.element(answered).toBeVisible();
});

it.each([
  { where: "its task", opened: TASK },
  { where: "the thread that asked", opened: ASKER },
])("says that the bot answered first and keeps the text begun, in $where", async ({ opened }) => {
  using answers = heldAnswers();
  const team = askedFelix();
  await using _app = await openApp(team, opened);
  if (opened === ASKER) await openLine(/^I asked Félix/);
  await start().click();
  await userEvent.keyboard("A3, please");
  settle();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => answers.sent).toHaveLength(1);
  team.reply("felix", "A2 is enough.");
  answers.settleWith("answered");
  await expect.element(line(/^Félix answered Léa before you: A2 is enough/)).toBeVisible();
  await expect.element(page.getByText("Your text did not leave:")).toBeVisible();
  await expect.element(page.getByText("A3, please")).toBeVisible();
  await page.getByRole("button", { name: "Erase", exact: true }).click();
  await expect.element(page.getByText("A3, please")).not.toBeInTheDocument();
  await expect.element(line(/^Félix answered Léa before you/)).toBeVisible();
});

it("takes the answer again when the one that came first fails on its way", async () => {
  using answers = heldAnswers();
  await using _app = await openApp(askedFelix(), TASK);
  await start().click();
  await userEvent.keyboard("A3");
  settle();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => answers.sent).toHaveLength(1);
  answers.settleWith("answered");
  await expect.element(card().getByRole("alert")).toMatchTextContent("Another answer is already");
  await expect.element(field()).toHaveValue("A3");
  await field().click();
  settle();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => answers.sent).toHaveLength(2);
});

it("keeps an answer that did not go through, and sends it again", async () => {
  using answers = heldAnswers();
  await using _app = await openApp(askedFelix(), TASK);
  await start().click();
  await userEvent.keyboard("A3");
  settle();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => answers.sent).toHaveLength(1);
  answers.settleWith("failed", "The bot mail store failed.");
  await expect.element(card().getByRole("alert")).toMatchTextContent("The bot mail store failed.");
  await expect.element(field()).toHaveValue("A3");
  await expect.element(field()).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => answers.sent).toHaveLength(2);
  answers.settleWith("closed");
  await expect
    .element(card().getByRole("alert"))
    .toMatchTextContent("This question no longer waits for an answer. Your text did not leave.");
  await expect.element(field()).toHaveValue("A3");
});

it("opens a line for bots asked together to the questions the person can answer", async () => {
  using answers = heldAnswers();
  const team = askedFelix({ nour: "Which headline?", ines: "Which printer?" });
  await using _app = await openApp(team, ASKER);
  await openLine(/^I asked Nour and Inès/);
  await openLine(/^I asked Nour: Which headline/);
  await start().click();
  await userEvent.keyboard("Clay, by hand");
  settle();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => answers.sent).toEqual([{ messageId: "ask-nour", text: "Clay, by hand" }]);
  team.reply("nour", "Clay, by hand", false, true);
  answers.settleWith(null);
  await expect.element(line(/^You answered Léa in place of Nour: Clay, by hand/)).toHaveFocus();
  await expect.element(line(/^I asked Inès: Which printer/)).toBeVisible();
  // Once all is answered, the group does not say that Nour replied.
  team.reply("ines", "The one by the door.");
  await expect.element(line(/^2 of 2 replies/)).toBeVisible();
});

it("offers no answer to an older server", async () => {
  await using app = await openApp(askedFelix(), TASK, { capabilities: {} });
  await expect
    .element(card())
    .toMatchTextContent("Félix will answer. There is nothing for you to do.");
  expect(start().elements()).toHaveLength(0);
  await app.goTo(ASKER);
  await openLine(/^I asked Félix/);
  await expect.element(page.getByText("Written by Léa to Félix")).toBeVisible();
  expect(start().elements()).toHaveLength(0);
});
