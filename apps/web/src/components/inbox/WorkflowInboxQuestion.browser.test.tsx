import { EnvironmentId, WorkflowRequestError, type WorkflowRun } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import type { EnvironmentWorkflowQuestion } from "@yunoo/client-runtime/state/codeWorkflows";
import { ToastProvider } from "../ui/toast";
import { InboxPage } from "./InboxPage";

const laptop = EnvironmentId.make("laptop");
type Reply = AsyncResult.AsyncResult<void, Error>;
const store = vi.hoisted(() => ({
  open: [] as Array<EnvironmentWorkflowQuestion>,
  isDenied: false,
  unread: [] as Array<EnvironmentId>,
  stopped: [] as Array<EnvironmentId>,
  loading: [] as Array<EnvironmentId>,
  cut: [] as Array<EnvironmentId>,
  sent: [] as Array<unknown>,
  reply: null as unknown as () => Promise<Reply>,
}));
const allowed = Atom.make(true);

vi.mock(import("~/state/inbox"), async (original) => ({
  ...(await original()),
  useEnvironmentInbox: () => ({
    items: [],
    updates: [],
    done: [],
    loaded: true,
    multipleEnvironments: false,
    othersCount: 0,
    hidden: [],
  }),
  useAutomationInbox: () => ({ waiting: [], done: [], loaded: true }),
  useInboxBadgeCount: () => store.open.length,
}));
vi.mock(import("~/state/codeWorkflows"), async (original) => ({
  ...(await original()),
  useWorkflowQuestions: () => ({
    entries: store.open,
    loading: store.loading,
    unread: store.unread,
    stopped: store.stopped,
    cut: store.cut,
  }),
}));
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      answerWorkflowQuestion: { permissionAtom: () => allowed } as never,
    },
  };
});
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScopeDenied: () => store.isDenied,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({ entries: [], loaded: true, answered: [] }),
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [
      {
        environmentId: laptop,
        label: "Laptop",
        connection: { phase: "connected" },
        entry: { enabled: true },
      },
    ],
  })) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => (value: unknown) => {
    store.sent.push(value);
    return store.reply();
  }) as never,
}));

const asked = (runId: string, minute: number): EnvironmentWorkflowQuestion => ({
  environmentId: laptop,
  item: {
    id: `workflow:${runId}`,
    createdAt: `2026-12-28T09:0${minute}:00.000Z`,
    doneAt: null,
    run: { runId, workflow: "publication" } as WorkflowRun,
    question: {
      runId,
      name: "ok",
      request: {
        title: `Publish ${runId}?`,
        choices: ["Publish", "Wait"],
        choiceDetails: [{ value: "Wait", requireReason: true }],
        data: { body: "Nothing **breaks**." },
      },
      askedAt: `2026-12-28T09:0${minute}:00.000Z`,
      thread: null,
    },
  },
});
const inbox = () => (
  <ToastProvider>
    <InboxPage />
  </ToastProvider>
);
const seed = async (...runIds: ReadonlyArray<string>) => {
  store.open = runIds.map((runId, index) => asked(runId, 9 - index));
  store.isDenied = false;
  store.unread = [];
  store.stopped = [];
  store.loading = [];
  store.cut = [];
  store.sent = [];
  store.reply = () => Promise.resolve(AsyncResult.success(undefined));
  await page.viewport(1280, 800);
};
const answers = (runId: string) => {
  store.open = store.open.filter(({ item }) => item.run.runId !== runId);
};

it("says of a paused run that its answer alone does not make it go on", async () => {
  await seed("a1");
  await using screen = await render(inbox());
  const alone = screen.getByText(/the run goes on once it is resumed too/);
  await expect.element(screen.getByRole("button", { name: "Publish", exact: true })).toBeVisible();
  await expect.element(alone).not.toBeInTheDocument();
  store.open = store.open.map(({ environmentId, item }) => ({
    environmentId,
    item: { ...item, run: { ...item.run, status: "paused" } },
  }));
  await screen.rerender(inbox());
  await expect.element(alone).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "See the run" })).toBeVisible();
});

it("answers a question with its reason, and opens the next one", async () => {
  await seed("a1", "a2");
  await using screen = await render(inbox());
  await expect.element(screen.getByRole("heading", { name: "Publish a1?" })).toBeVisible();
  await expect.element(screen.getByText("breaks")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "See the run" }))
    .toHaveAttribute("href", "/automations/laptop/code?workflow=publication&run=a1");
  await screen.getByRole("button", { name: "Wait", exact: true }).click();
  await expect.element(screen.getByText("Wait needs a reason.")).toBeVisible();
  expect(store.sent).toEqual([]);
  await screen.getByRole("textbox").fill("After the demo");
  await screen.getByRole("button", { name: "Wait", exact: true }).click();
  await expect.element(screen.getByRole("heading", { name: "Publish a2?" })).toBeVisible();
  expect(store.sent).toEqual([
    {
      environmentId: laptop,
      input: { runId: "a1", name: "ok", choice: "Wait", reason: "After the demo" },
    },
  ]);
  await expect.element(screen.getByRole("textbox")).not.toBeInTheDocument();
});

it("keeps a question answered elsewhere on screen, with what was typed and no choice", async () => {
  await seed("b1", "b2");
  await using screen = await render(inbox());
  await screen.getByRole("button", { name: "Add a reason" }).click();
  await screen.getByRole("textbox").fill("Half a sentence");
  answers("b1");
  await screen.rerender(inbox());
  await expect.element(screen.getByText("This question no longer waits for you.")).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Publish b1?" })).toBeVisible();
  await expect.element(screen.getByRole("textbox")).toHaveValue("Half a sentence");
  await expect
    .element(screen.getByRole("button", { name: "Publish", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByTestId("inbox-workflow-b1")).not.toBeInTheDocument();
});

it("says that another answer came first, though the question left before the reply", async () => {
  await seed("c1", "c2");
  const reply = Promise.withResolvers<Reply>();
  store.reply = () => reply.promise;
  await using screen = await render(inbox());
  await screen.getByRole("button", { name: "Publish", exact: true }).click();
  answers("c1");
  await screen.rerender(inbox());
  await expect
    .element(screen.getByText("This question no longer waits for you."))
    .not.toBeInTheDocument();
  reply.resolve(
    AsyncResult.failure(
      Cause.fail(new WorkflowRequestError({ message: "Already answered.", isAnswered: true })),
    ),
  );
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Another answer to “Publish c1?” was already taken, so yours was not.");
  await expect.element(screen.getByRole("heading", { name: "Publish c1?" })).toBeVisible();
});

it.each([
  ["isStuck", /this run cannot go on.*The question stays open/],
  ["isLoading", /is not loaded yet\. Answer again in a moment\.$/],
] as const)("keeps a question open whose run cannot take the answer now: %s", async (why, said) => {
  await seed("held");
  store.reply = async () =>
    AsyncResult.failure(Cause.fail(new WorkflowRequestError({ message: "No.", [why]: true })));
  await using screen = await render(inbox());
  const publish = screen.getByRole("button", { name: "Publish", exact: true });
  await publish.click();
  await expect.element(screen.getByText(said)).toBeVisible();
  await expect.element(publish).toBeEnabled();
});

it("says it over the page when the person has moved on, and leaves them there", async () => {
  await seed("d1", "d2");
  const reply = Promise.withResolvers<Reply>();
  store.reply = () => reply.promise;
  await using screen = await render(inbox());
  await screen.getByRole("button", { name: "Publish", exact: true }).click();
  await screen.getByTestId("inbox-workflow-d2").click();
  reply.resolve(
    AsyncResult.failure(
      Cause.fail(new WorkflowRequestError({ message: "Already answered.", isAnswered: true })),
    ),
  );
  // A message over the page is outside of it.
  await expect.element(page.getByText(/^Another answer to “Publish d1\?”/)).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Publish d2?" })).toBeVisible();
});

it.each([
  { how: "the connection dropped", cause: Cause.interrupt() },
  { how: "the reply was lost", cause: Cause.fail(new Error("SocketCloseError")) },
])("says that no answer came when $how, and lets the person try again", async ({ cause }) => {
  await seed("l1");
  store.reply = () => Promise.resolve(AsyncResult.failure(cause));
  await using screen = await render(inbox());
  await screen.getByRole("button", { name: "Publish", exact: true }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("No answer came. Look at where the run is before you try again.");
  await expect.element(screen.getByRole("button", { name: "Publish", exact: true })).toBeEnabled();
});

it("shows the question without its choices to a connection that cannot answer", async () => {
  await seed("e1");
  store.isDenied = true;
  await using screen = await render(inbox());
  await expect.element(screen.getByRole("heading", { name: "Publish e1?" })).toBeVisible();
  await expect
    .element(screen.getByText("This connection can read the question, not answer it."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Publish", exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Add a reason" }))
    .not.toBeInTheDocument();
});

it("holds the question read while the files are stopped, and does not say it is over", async () => {
  await seed("f1");
  await using screen = await render(inbox());
  const publish = screen.getByRole("button", { name: "Publish", exact: true });
  await expect.element(publish).toBeEnabled();
  const open = store.open;
  store.open = [];
  store.stopped = [laptop];
  await screen.rerender(inbox());
  await expect
    .element(
      screen.getByText(
        "The workflow files are stopped on Laptop. You can answer once they are allowed again.",
      ),
    )
    .toBeVisible();
  await expect.element(publish).toBeDisabled();
  // Allowed again, its server takes a while to say what still waits.
  store.stopped = [];
  store.loading = [laptop];
  await screen.rerender(inbox());
  await expect.element(screen.getByText("Checking that this still waits for you…")).toBeVisible();
  await expect.element(publish).toBeDisabled();
  store.open = open;
  store.loading = [];
  await screen.rerender(inbox());
  await expect.element(publish).toBeEnabled();
});

it("gives its choices back to a question said to be over that is listed again", async () => {
  await seed("h1", "h2");
  await using screen = await render(inbox());
  const open = store.open;
  answers("h1");
  await screen.rerender(inbox());
  await expect.element(screen.getByText("This question no longer waits for you.")).toBeVisible();
  store.open = open;
  await screen.rerender(inbox());
  await expect.element(screen.getByRole("heading", { name: "Publish h1?" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Publish", exact: true })).toBeEnabled();
});

it("keeps the question read when a newer one comes, though it was not picked", async () => {
  await seed("i1");
  await using screen = await render(inbox());
  await expect.element(screen.getByRole("heading", { name: "Publish i1?" })).toBeVisible();
  store.open = [asked("i2", 9), asked("i1", 1)];
  await screen.rerender(inbox());
  await expect.element(screen.getByTestId("inbox-workflow-i2")).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Publish i1?" })).toBeVisible();
  await expect
    .element(screen.getByTestId("inbox-workflow-i1"))
    .toHaveAttribute("aria-current", "true");
  await screen.getByRole("button", { name: "Publish", exact: true }).click();
  await expect.poll(() => store.sent).toHaveLength(1);
  expect(store.sent).toMatchObject([{ input: { runId: "i1" } }]);
});

it("opens the question that was read on the way back from its run", async () => {
  await seed("j2", "j1");
  await using screen = await render(inbox());
  await screen.getByTestId("inbox-workflow-j1").click();
  await expect.element(screen.getByRole("heading", { name: "Publish j1?" })).toBeVisible();
  await expect.poll(() => screen.router?.state.location.search).toMatchObject({ env: laptop });
  // The page is left, then comes back at the address it had.
  const back = screen.router?.state.location.href;
  await screen.unmount();
  store.open = [asked("j3", 9), ...store.open];
  await using again = await render(inbox(), { router: back ?? "/" });
  await expect.element(again.getByRole("heading", { name: "Publish j1?" })).toBeVisible();
});

it("says that the list could not be read, not that it checks", async () => {
  await seed("l1");
  await using screen = await render(inbox());
  await expect.element(screen.getByRole("heading", { name: "Publish l1?" })).toBeVisible();
  store.open = [];
  store.unread = [laptop];
  await screen.rerender(inbox());
  await expect
    .element(
      screen.getByText("What the workflows ask could not be read. You can answer once it is."),
    )
    .toBeVisible();
  await expect
    .element(screen.getByText("Checking that this still waits for you…"))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Publish", exact: true })).toBeDisabled();
});

it("leaves the address of the page it goes to alone", async () => {
  await seed("m2", "m1");
  await using screen = await render(inbox());
  await expect.element(screen.getByRole("heading", { name: "Publish m2?" })).toBeVisible();
  const router = screen.router!;
  await expect.poll(() => router.state.location.search).toMatchObject({ env: laptop });
  // The test's router keeps the page on screen, as the app does while the next one loads.
  await act(() =>
    router.navigate({
      to: "/automations/$environmentId/code",
      params: { environmentId: laptop },
      search: { run: "m2" },
    }),
  );
  await screen.getByTestId("inbox-workflow-m1").click();
  await expect.element(screen.getByRole("heading", { name: "Publish m1?" })).toBeVisible();
  expect(router.state.location.pathname).toBe(`/automations/${laptop}/code`);
  expect(router.state.location.search).toEqual({ run: "m2" });
});

it("says that a machine asks more than the list holds", async () => {
  await seed("k1");
  store.cut = [laptop];
  await using screen = await render(inbox());
  await expect
    .element(screen.getByText(/^Too many runs wait on Laptop to list them all/))
    .toBeVisible();
});

it("says that what the workflows ask could not be read", async () => {
  await seed();
  store.unread = [laptop];
  await using screen = await render(inbox());
  await expect
    .element(screen.getByText("The workflows written in code on Laptop could not be read."))
    .toBeVisible();
});

it("says that the question was closed, in the app's words", async () => {
  await seed("g1");
  store.reply = () =>
    Promise.resolve(
      AsyncResult.failure(
        Cause.fail(
          new WorkflowRequestError({ message: "This question is closed.", isClosed: true }),
        ),
      ),
    );
  await using screen = await render(inbox());
  const publish = screen.getByRole("button", { name: "Publish", exact: true });
  await publish.click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("The question “Publish g1?” is closed now, and your answer was not taken.");
  await expect.element(publish).not.toBeInTheDocument();
});
