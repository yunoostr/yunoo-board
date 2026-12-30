import type {
  Bot,
  BotId,
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  YunooIssue,
  YunooIssueId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { NewDesignFrame } from "../../../../test/newDesignFrame";
import { render } from "../../../../test/render";

const at = "2026-12-10T00:00:00.000Z" as IsoDateTime;
const environmentId = "ticket-env" as EnvironmentId;
const felix = {
  id: "felix" as BotId,
  name: "Félix",
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: at,
  updatedAt: at,
} satisfies Bot;

const issue = (id: string, fields: Partial<YunooIssue> = {}): YunooIssue => ({
  id: id as YunooIssueId,
  projectId: "project-1" as ProjectId,
  number: 1,
  identifier: "YUN-1",
  title: "Count the places left",
  description: "",
  status: "todo",
  priority: "none",
  assignee: null,
  labels: ["cours"],
  createdBy: { type: "owner" },
  pullRequestUrl: null,
  createdAt: at,
  updatedAt: at,
  ...fields,
});

const state = vi.hoisted(() => ({
  update: vi.fn(),
  comment: vi.fn(),
  activity: [] as ReadonlyArray<object>,
}));

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useBlocker: (() => undefined) as never,
}));
vi.mock(import("~/state/yunooIssues"), async (original) => ({
  ...(await original()),
  useYunooIssueDetail: () =>
    ({
      data: { comments: [], activity: state.activity },
      error: null,
      isPending: false,
      refresh: () => {},
    }) as never,
}));
vi.mock(import("~/state/inbox"), async (original) => ({
  ...(await original()),
  useEnvironmentInbox: () => ({ items: [], hidden: [], loaded: true }) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => {
  const { useAtomCommand } = await original();
  const { yunooIssueEnvironment } = await import("~/state/yunooIssues");
  return {
    useAtomCommand: (command, options) =>
      Object.is(command, yunooIssueEnvironment.update)
        ? (state.update as never)
        : Object.is(command, yunooIssueEnvironment.comment)
          ? (state.comment as never)
          : useAtomCommand(command, options),
  };
});

import { YunooTicket } from "./YunooTicket";

const ticket = (shown: YunooIssue | null) => (
  <NewDesignFrame>
    {shown === null ? null : (
      <YunooTicket
        key={shown.id}
        issue={shown}
        environmentId={environmentId}
        bots={[felix]}
        project={undefined}
      />
    )}
  </NewDesignFrame>
);

function open(id: string) {
  state.update.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.comment.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  return render(ticket(issue(id)));
}

it("keeps a comment being written while another issue or page is open, until it is sent", async () => {
  await using screen = await open("one");
  const field = screen.getByRole("textbox", { name: "Comment" });
  await userEvent.fill(field, "Half a sentence");

  await screen.rerender(ticket(issue("two")));
  await expect.element(field).toHaveValue("");
  await screen.rerender(ticket(null));
  await expect.element(field).not.toBeInTheDocument();
  await screen.rerender(ticket(issue("one")));
  await expect.element(field).toHaveValue("Half a sentence");

  // A comment that did not go stays in the field.
  state.comment.mockResolvedValueOnce(AsyncResult.failure(Cause.fail("Try again")));
  const send = screen.getByRole("button", { name: "Comment", exact: true });
  await send.click();
  await vi.waitFor(() => expect(state.comment).toHaveBeenCalledTimes(1));
  await expect.element(field).toHaveValue("Half a sentence");
  await send.click();
  await expect.element(field).toHaveValue("");
  expect(state.comment).toHaveBeenLastCalledWith({
    environmentId,
    input: { id: "one", body: "Half a sentence" },
  });
});

it("says in French what you did, and what a bot did", async () => {
  const task = (id: string, actor: object) => ({
    id,
    actor,
    change: { field: "task", state: "started", threadId: "thread-1" },
    createdAt: at,
  });
  using _activity = {
    [Symbol.dispose]: () => {
      state.activity = [];
    },
  };
  state.activity = [task("a", { type: "owner" }), task("b", { type: "bot", botId: felix.id })];
  await using screen = await render(ticket(issue("french")), { locale: "fr" });
  const timeline = screen.getByTestId("yunoo-issue-timeline");
  await expect.element(timeline).toMatchTextContent(/Vous avez créé le ticket/);
  await expect.element(timeline).toMatchTextContent(/Vous avez commencé à travailler/);
  await expect.element(timeline).toMatchTextContent(/Félix a commencé à travailler/);
});

it("changes the status, the priority, the labels and the pull request", async () => {
  await using screen = await open("fields");
  const sent = () => state.update.mock.lastCall?.[0]?.input;
  await screen.getByRole("button", { name: "Status: Todo" }).click();
  await page.getByRole("menuitemradio", { name: "In Review" }).click();
  await vi.waitFor(() => expect(sent()).toEqual({ id: "fields", status: "in_review" }));

  await screen.getByRole("button", { name: /^Priority: / }).click();
  await page.getByRole("menuitemradio", { name: "High" }).click();
  await vi.waitFor(() => expect(sent()).toEqual({ id: "fields", priority: "high" }));

  await screen.getByRole("button", { name: "Add labels" }).click();
  await userEvent.fill(page.getByRole("textbox", { name: "Labels" }), "accueil");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sent()).toEqual({ id: "fields", labels: ["cours", "accueil"] }));
  await userEvent.keyboard("{Escape}");
  await screen.getByRole("button", { name: "Remove the label cours" }).click();
  await vi.waitFor(() => expect(sent()).toEqual({ id: "fields", labels: ["accueil"] }));

  const address = screen.getByRole("textbox", { name: "Pull request" });
  await userEvent.fill(address, "not an address");
  await userEvent.keyboard("{Enter}");
  await expect.element(address).toHaveAttribute("aria-invalid", "true");
  await userEvent.fill(address, "https://github.com/atelier/poterie-web/pull/9");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(sent()).toEqual({
      id: "fields",
      pullRequestUrl: "https://github.com/atelier/poterie-web/pull/9",
    }),
  );
});

it("saves the title when the field is left, and says when it was not saved", async () => {
  await using screen = await open("title");
  const title = screen.getByRole("textbox", { name: "Title" });
  state.update.mockResolvedValueOnce(AsyncResult.failure(Cause.fail("Offline")));
  await userEvent.fill(title, "Count the places");
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByRole("alert")).toMatchTextContent("Not saved.");
  await expect.element(title).toHaveValue("Count the places");
});

it("does not put back a label that another window took off", async () => {
  await using screen = await open("windows");
  const sent = () => state.update.mock.lastCall?.[0]?.input;
  const add = async (name: string) => {
    await screen.getByRole("button", { name: "Add labels" }).click();
    await userEvent.fill(page.getByRole("textbox", { name: "Labels" }), name);
    await userEvent.keyboard("{Enter}{Escape}");
  };
  await add("accueil");
  await vi.waitFor(() => expect(sent()).toEqual({ id: "windows", labels: ["cours", "accueil"] }));
  // The read that shows it, then the one after another window took both off.
  await screen.rerender(ticket(issue("windows", { labels: ["cours", "accueil"] })));
  await screen.rerender(ticket(issue("windows", { labels: [] })));
  await expect
    .element(screen.getByRole("button", { name: "Remove the label accueil" }))
    .not.toBeInTheDocument();
  await add("four");
  await vi.waitFor(() => expect(sent()).toEqual({ id: "windows", labels: ["four"] }));
});
