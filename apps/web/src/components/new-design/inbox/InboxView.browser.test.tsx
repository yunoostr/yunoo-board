import { spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import { type AutomationInboxItem, type BotId, type InboxItem, SpaceId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import * as fixtures from "./inboxTestFixtures";

const store = vi.hoisted(() => ({
  items: [] as Array<InboxItem>,
  done: [] as Array<InboxItem>,
  automations: [] as Array<AutomationInboxItem>,
  workflows: [] as Array<object>,
  apps: [] as Array<object>,
  threads: [] as Array<object>,
  /** The bots of the second space, when there is one. */
  shop: null as ReadonlyArray<string> | null,
  /** Every command sent, by what it is, with its input. */
  sent: [] as Array<{ readonly command: string; readonly input: object }>,
  /** What the last answer would bring back if it did not go through. */
  kept: undefined as object | undefined,
}));
const entry = <Item extends object>(item: Item) => ({ environmentId: fixtures.home, item });
const answers = vi.hoisted(() => (command: string) => (input: { readonly input: object }) => {
  store.sent.push({ command, input: input.input });
  return Promise.resolve({ _tag: "Success" });
});

// The bot bar needs live environments; the frame only gives it a place.
vi.mock(import("../../Sidebar"), () => ({ default: (() => null) as never }));
vi.mock(import("~/state/inbox"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentInbox: () => ({
      items: store.items.map(entry),
      updates: [],
      done: store.done.map(entry),
      loaded: true,
      multipleEnvironments: false,
      othersCount: 0,
      hidden: [],
    }),
    useAutomationInbox: () => ({
      waiting: store.automations.map(entry),
      done: [],
      loaded: true,
    }),
    useInboxBadgeCount: () =>
      store.items.length + store.automations.length + store.workflows.length + store.apps.length,
    // As the real one: what is answered leaves the list as the answer goes out.
    inboxDecision: (_environmentId, item) => ({
      begin: (_outcome, draft) => {
        store.items = store.items.filter(({ id }) => id !== item.id);
        store.kept = draft;
      },
      rollback: () => {},
      restored: () => undefined,
    }),
  };
});
vi.mock(import("~/state/spaces"), async (original) => ({
  ...(await original()),
  useSpaceView: () => viewNow(useSpaceStore(({ open }) => open)),
}));
vi.mock(import("~/state/codeWorkflows"), async (original) => ({
  ...(await original()),
  useWorkflowQuestions: () => ({
    entries: store.workflows as never,
    loading: [],
    unread: [],
    stopped: [],
    cut: [],
  }),
}));
vi.mock(import("~/state/appTroubles"), async (original) => ({
  ...(await original()),
  useAppTroubles: () => ({ entries: store.apps as never, loading: [] }),
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({
    entries: fixtures.bots.map((bot) => ({ environmentId: fixtures.home, bot })),
    loaded: true,
    answered: [],
  }),
  useBotsOf: (environmentId) => ({ environmentId, loaded: true, bots: fixtures.bots }),
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
  useProject: () => ({ title: "poterie-web", isScratch: false }) as never,
  useVisibleThreadShells: () => store.threads as never,
  useQuietThreadVisibleTurnItems: () => [],
  useAssistantMessageText: () => "On s'inscrit en deux champs.",
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  usePullRequestsSupported: () => true,
  // Its links do not go through this device.
  useEnvironment: (id) =>
    id === null ? null : ({ label: "Serveur", connection: { phase: "available" } } as never),
  useEnvironments: () =>
    ({
      environments: [
        {
          environmentId: fixtures.home,
          label: "Serveur",
          connection: { phase: "connected" },
          entry: { enabled: true },
        },
      ],
    }) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
  useEnvironmentScopeDenied: () => false,
}));
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const allowed = Atom.make(true);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      answerWorkflowQuestion: { permissionAtom: () => allowed } as never,
    },
  };
});
vi.mock(import("~/state/threads"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    threadEnvironment: {
      ...actual.threadEnvironment,
      respondToApproval: "approval" as never,
      respondToUserInput: "question" as never,
      interruptTurn: "stop" as never,
    },
  };
});
vi.mock(import("~/state/use-orchestration-command"), async (original) => ({
  ...(await original()),
  useOrchestrationCommand: ((command: string) => answers(command)) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: string | object) =>
    answers(typeof command === "string" ? command : "other")) as never,
}));
vi.mock(import("../../pullRequest/usePullRequestDetail"), async (original) => ({
  ...(await original()),
  usePullRequestDetail: () =>
    ({ detail: fixtures.pullRequestDetail, detailQuery: { refresh: () => {} } }) as never,
}));

import { useSpaceStore } from "~/spaceStore";
import { InboxPage } from "../../inbox/InboxPage";
import { AppFrame } from "../AppFrame";

const SHOP = SpaceId.make("shop");
const space = (id: SpaceId, name: string | null) => ({
  id,
  name,
  color: "#c8643c",
  icon: null,
  isDefault: name === null,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
});
const viewNow = (open: Parameters<typeof spaceView>[1]) => {
  const { shop } = store;
  if (shop === null) return spaceView(new Map(), null);
  const spaces = [space(SpaceId.make("home"), null), space(SHOP, "Bookshop")];
  const bots = shop.map((id) => ({ botId: id as BotId, spaceId: SHOP }));
  return spaceView(new Map([[fixtures.home, shownSpaces({ spaces, bots }, "Pottery")]]), open);
};
const enter = (spaceId: SpaceId) =>
  useSpaceStore.getState().setOpen({ environmentId: fixtures.home, spaceId });

const seed = (next: Partial<Omit<typeof store, "sent" | "kept">>) => {
  Object.assign(
    store,
    { items: [], done: [], automations: [], workflows: [], apps: [], threads: [], sent: [] },
    { shop: null },
    next,
  );
  useSpaceStore.getState().setOpen(null);
};
const open = async () => {
  await page.viewport(1440, 900);
  return render(
    <AppFrame>
      <InboxPage />
    </AppFrame>,
    { router: "/inbox" },
  );
};
/** Past the moment a request takes no answer, so a press meant for the last one is not taken. */
const clock = vi.hoisted(() => ({ now: 1_000 }));
vi.spyOn(performance, "now").mockImplementation(() => clock.now);
const settle = () => void (clock.now += 550);
const answersSent = () =>
  store.sent.filter(({ command }) => command !== "other").map(({ input }) => input);
const title = (screen: Awaited<ReturnType<typeof open>>) =>
  screen.getByRole("heading", { level: 2 });

it("answers a question with its number, then opens the next request", async () => {
  seed({ items: [fixtures.command, fixtures.question] });
  await using screen = await open();
  await screen.getByTestId("inbox-item-annonce").click();
  await expect.element(title(screen)).toHaveTextContent("J'envoie l'annonce aux 42 personnes ?");
  await expect.element(screen.getByText("Recommended")).toBeVisible();
  settle();
  await userEvent.keyboard("2");
  expect(answersSent()).toEqual([
    {
      threadId: "thread-annonce",
      requestId: "r-annonce",
      answers: { envoi: "Attendre lundi" },
    },
  ]);
  await expect.element(title(screen)).toHaveTextContent("Félix wants to run a command");
  // The key held or pressed again does nothing to an approval.
  settle();
  await userEvent.keyboard("1y");
  expect(answersSent()).toHaveLength(1);
});

it("sends the owner's own words, and leaves a digit typed in the field alone", async () => {
  seed({ items: [fixtures.question] });
  await using screen = await open();
  settle();
  await screen
    .getByRole("textbox", { name: "Or answer something else to Colette" })
    .fill("Plutôt mardi 1");
  await userEvent.keyboard("{Enter}");
  expect(answersSent()).toMatchObject([{ answers: { envoi: "Plutôt mardi 1" } }]);
  await expect
    .element(
      screen.getByText("Your bots are getting on with it. Their questions will arrive here."),
    )
    .toBeVisible();
});

it("asks several questions one by one and sends them together", async () => {
  seed({ items: [fixtures.questions] });
  await using screen = await open();
  await expect.element(screen.getByText("Question 1 of 3")).toBeVisible();
  settle();
  await screen.getByRole("button", { name: /Sobre/ }).click();
  await expect.element(screen.getByText("Question 2 of 3")).toBeVisible();
  const next = screen.getByRole("button", { name: "Next question" });
  await expect.element(next).toBeDisabled();
  settle();
  await userEvent.keyboard("1");
  await userEvent.keyboard("3");
  await next.click();
  await expect.element(title(screen)).toHaveTextContent("Qui la signe ?");
  settle();
  await screen.getByRole("textbox", { name: "Your answer" }).fill("Colette");
  await screen.getByRole("button", { name: "Send the answers" }).click();
  expect(answersSent()).toMatchObject([
    { answers: { ton: "Sobre", sujets: ["Le cours du soir", "Le four"], signature: "Colette" } },
  ]);
});

it("shows a command whole, with its author, its folder and its machine, then allows it once", async () => {
  seed({ items: [fixtures.command] });
  await using screen = await open();
  const text = screen.getByLabelText("The exact text");
  await expect.element(text).toMatchTextContent('rm -rf "$SITE/ancien"');
  for (const fact of [
    "3 lines, in this order",
    "Written by Félix",
    "/home/atelier/worktrees/poterie-web/cours-du-soir",
    "Serveur",
    "Supervised",
  ]) {
    await expect.element(screen.getByText(fact)).toBeVisible();
  }
  const allow = screen.getByRole("button", { name: "Allow", exact: true });
  // As it opens, a press was meant for the request before it.
  await allow.click();
  expect(answersSent()).toEqual([]);
  settle();
  await allow.click();
  expect(answersSent()).toEqual([
    { threadId: "thread-ligne", requestId: "r-ligne", decision: "accept" },
  ]);
});

it("does not pass off the agent's reason as what it would do", async () => {
  const approval = fixtures.command as Extract<InboxItem, { kind: "approval" }>;
  seed({
    items: [{ ...approval, command: null, reason: "Je range.", summary: "Je range." }],
  });
  await using screen = await open();
  await expect
    .element(screen.getByText("The agent does not say more about this request."))
    .toBeVisible();
  await expect.element(screen.getByLabelText("The exact text")).not.toBeInTheDocument();
});

it("never allows on a double click", async () => {
  seed({ items: [fixtures.command, fixtures.fileRead] });
  await using screen = await open();
  settle();
  await screen.getByRole("button", { name: "Refuse", exact: true }).dblClick();
  settle();
  expect(answersSent()).toMatchObject([{ requestId: "r-ligne", decision: "decline" }]);
  await expect.element(title(screen)).toHaveTextContent("Marin wants to read a file");
});

it("waits for a request's text before offering to allow it", async () => {
  const approval = fixtures.command as Extract<InboxItem, { kind: "approval" }>;
  // A new element each time: React skips one it has just drawn.
  const again = () => (
    <AppFrame>
      <InboxPage />
    </AppFrame>
  );
  seed({
    items: [
      {
        ...approval,
        command: null,
        reason: null,
        summary: "",
        options: [],
        projectRules: null,
        detailPending: true,
      },
    ],
  });
  await using screen = await open();
  const allow = screen.getByRole("button", { name: "Allow", exact: true });
  const refuse = screen.getByRole("button", { name: "Refuse", exact: true });
  await expect
    .element(screen.getByText("The text of this request has not arrived yet."))
    .toBeVisible();
  await expect.element(refuse).toBeEnabled();
  await expect.element(allow).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Other answers" }))
    .not.toBeInTheDocument();
  settle();

  // A press that lands as the text arrives was not meant for it.
  store.items = [approval];
  await screen.rerender(again());
  await expect.element(screen.getByLabelText("The exact text")).toMatchTextContent("vp run build");
  await allow.click();
  await refuse.click();
  expect(answersSent()).toEqual([]);

  // Nor one that lands as the text becomes another.
  settle();
  store.items = [{ ...approval, command: "rm -rf dist" }];
  await screen.rerender(again());
  await expect.element(screen.getByLabelText("The exact text")).toMatchTextContent("rm -rf dist");
  await allow.click();
  expect(answersSent()).toEqual([]);
  settle();
  await allow.click();
  expect(answersSent()).toMatchObject([{ requestId: "r-ligne", decision: "accept" }]);
});

it("keeps the project's rules and the other answers behind their menu", async () => {
  seed({ items: [fixtures.command] });
  await using screen = await open();
  settle();
  await screen.getByRole("button", { name: "Other answers" }).click();
  await expect
    .element(page.getByRole("menuitem", { name: "Always allow this session" }))
    .toBeVisible();
  await page.getByRole("menuitem", { name: "Always allow in this project…" }).click();
  await expect.element(page.getByText("Bash(rsync -a dist/ *)")).toBeVisible();
  settle();
  await page.getByRole("button", { name: "Save and approve" }).click();
  expect(answersSent()).toMatchObject([{ decision: "acceptAlways" }]);
});

it("says a long command scrolls, and holds all of it", async () => {
  seed({ items: [fixtures.longCommand] });
  await using screen = await open();
  await expect.element(screen.getByText("Scroll to read all of it.")).toBeVisible();
  await expect.element(screen.getByLabelText("The exact text")).toMatchTextContent("lot-60");
});

it("offers no way to accept a request it does not know, and leads to its thread", async () => {
  seed({ items: [fixtures.unknownAsk] });
  await using screen = await open();
  await expect.element(screen.getByText("node scripts/commande.mjs")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Allow", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Refuse", exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("This request may need more than what is shown here."))
    .toBeVisible();
  // Nor for good, though its rules came with it.
  await expect
    .element(screen.getByRole("button", { name: "Other answers" }))
    .not.toBeInTheDocument();
});

it("keeps the choice just made with its answer, to bring it back if that does not go through", async () => {
  seed({ items: [fixtures.question] });
  await using _screen = await open();
  settle();
  await userEvent.keyboard("2");
  expect(store.kept).toMatchObject({
    edits: { envoi: { selectedOptionValues: ["Attendre lundi"] } },
  });
});

it("shows everything a call sends to an app", async () => {
  seed({ items: [fixtures.appCall] });
  await using screen = await open();
  await expect.element(title(screen)).toHaveTextContent("Colette wants to send an email");
  for (const part of [
    "Marin may not write with this account.",
    "jeanne@exemple.example",
    "Votre bon cadeau est prolongé jusqu'au 30 juin.",
    "Written by Colette",
  ]) {
    await expect.element(screen.getByText(part, { exact: false }).first()).toBeVisible();
  }
});

it("accepts a plan, asks for one again, and asks before it merges", async () => {
  seed({ items: [fixtures.pullRequest, fixtures.plan, fixtures.failedPlan] });
  await using screen = await open();
  settle();
  await screen.getByRole("button", { name: "Merge", exact: true }).click();
  await expect.element(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await screen.getByTestId("inbox-item-at43").click();
  await expect.element(screen.getByText("Lister les bons non utilisés")).toBeVisible();
  settle();
  await screen.getByRole("button", { name: "Accept the plan" }).click();
  await expect.element(title(screen)).toMatchTextContent("AT-38");
  settle();
  await screen.getByRole("button", { name: "Ask for a plan again" }).click();
  expect(store.sent.map(({ input }) => input).filter((input) => "decision" in input)).toMatchObject(
    [
      { id: "issue-43", decision: "approve" },
      { id: "issue-38", decision: "request-changes" },
    ],
  );
});

it("shows what an automation changes, in order, and what each answer leads to", async () => {
  seed({ automations: [fixtures.automation] });
  await using screen = await open();
  const yes = screen.getByRole("region", { name: "If you choose “Approve”" });
  await expect
    .element(yes)
    .toMatchTextContent(/1gets a comment2moves to En cours3will be assigned/);
  await expect
    .element(screen.getByRole("region", { name: "If you choose “Refuse”" }))
    .toMatchTextContent("Nothing changes: the automation ends there.");
  settle();
  await screen.getByRole("button", { name: "Refuse", exact: true }).click();
  expect(store.sent.at(-1)?.input).toEqual({ id: "run-1:ok", approve: false });
});

it("lists a workflow's question and a lost app beside the bots' requests", async () => {
  seed({
    items: [fixtures.betweenBots],
    workflows: [fixtures.workflow],
    apps: [fixtures.appTrouble],
  });
  await using screen = await open();
  await screen.getByTestId("inbox-workflow-run-9").click();
  await expect.element(title(screen)).toHaveTextContent("Quel prix pour l'atelier des enfants ?");
  settle();
  await userEvent.keyboard("1");
  expect(store.sent.map(({ input }) => input)).toContainEqual({
    runId: "run-9",
    name: "prix",
    choice: "14 €",
  });
  await screen.getByTestId("inbox-app-lost:gmail").click();
  await expect.element(title(screen)).toHaveTextContent("The connection to Gmail has expired");
  await screen.getByTestId("inbox-item-echange").click();
  const goOn = screen.getByRole("button", { name: "Yes, let it continue" });
  await expect.element(goOn).toBeVisible();
  settle();
  await goOn.click();
  expect(store.sent.map(({ input }) => input)).toContainEqual({
    exchangeId: "m2",
    decision: "continue",
  });
});

it("closes a request answered elsewhere, without its buttons, and keeps it on screen", async () => {
  seed({ items: [fixtures.command, fixtures.question] });
  await using screen = await open();
  await expect.element(title(screen)).toHaveTextContent("Félix wants to run a command");
  store.items = [fixtures.question];
  await screen.rerender(
    <AppFrame>
      <InboxPage />
    </AppFrame>,
  );
  await expect.element(screen.getByText("No longer waiting")).toBeVisible();
  await expect.element(title(screen)).toHaveTextContent("Félix wants to run a command");
  await expect
    .element(screen.getByRole("button", { name: "Allow", exact: true }))
    .not.toBeInTheDocument();
});

it("keeps what was decided readable, and lists what moves on without the owner", async () => {
  seed({
    done: [fixtures.answered],
    threads: [fixtures.movingThread("thread-four", "paul", "Réparer le four")],
  });
  await using screen = await open();
  await expect.element(screen.getByText("Nothing is waiting for you.").first()).toBeVisible();
  await screen.getByRole("button", { name: "1 other topic moves on without you" }).click();
  await expect.element(page.getByText("Réparer le four")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await screen.getByRole("tab", { name: "Decided" }).click();
  await expect.element(screen.getByText("node scripts/commande.mjs --sacs 20")).toBeVisible();
  await expect.element(screen.getByText("You refused the command").last()).toBeVisible();
});

it("shows the open space's requests and topics, and says what waits in the others", async () => {
  seed({
    shop: ["paul"],
    items: [fixtures.question],
    threads: [
      fixtures.movingThread("thread-four", "paul", "Réparer le four"),
      fixtures.movingThread("thread-site", "marin", "Refaire le site"),
    ],
  });
  enter(SHOP);
  await using screen = await open();
  await expect.element(screen.getByText("Nothing is waiting in Bookshop.").first()).toBeVisible();
  await expect.element(screen.getByTestId("inbox-item-annonce")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "1 other topic moves on without you" }).click();
  await expect.element(page.getByText("Réparer le four")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByText("1 request is waiting in other spaces.")).toBeVisible();
  await screen.getByRole("button", { name: "See everything together" }).click();
  await expect.element(screen.getByTestId("inbox-item-annonce")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "2 other topics move on without you" }))
    .toBeVisible();
});

it("closes what is read when a space without it opens", async () => {
  seed({ shop: ["paul"], items: [fixtures.question] });
  await using screen = await open();
  await expect.element(title(screen)).toHaveTextContent("J'envoie l'annonce aux 42 personnes ?");
  enter(SHOP);
  await expect.element(title(screen)).not.toBeInTheDocument();
  await expect.element(screen.getByText("1 request is waiting in other spaces.")).toBeVisible();
});
