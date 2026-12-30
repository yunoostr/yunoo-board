import { EnvironmentId, type IssueDetail } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { NewDesignFrame } from "../../../test/newDesignFrame";
import { act, render } from "../../../test/render";
const detail = vi.hoisted(() => ({
  tracker: "github",
  host: "github.com",
  scope: "owner/repo",
  key: "7",
  displayKey: "#7",
  title: "Something is broken",
  url: "https://github.com/owner/repo/issues/7",
  author: null,
  state: { category: "open", name: "Open" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  closedAt: null,
  assignees: [],
  labels: [],
  commentCount: 0,
  projectId: "project-1",
  projectTitle: "Project",
  writable: true,
  capabilities: {
    create: false,
    edit: true,
    comment: false,
    labels: true,
    assignees: true,
    reactions: false,
    templates: false,
    linkedPullRequests: false,
    events: false,
    search: false,
  },
  viewerPermissions: {
    setState: false,
    comment: false,
    edit: true,
    labels: true,
    assignees: true,
  },
  states: [],
  viewer: null,
  body: "",
  comments: [],
  commentsCursor: null,
  events: [],
  linkedPullRequests: [],
})) as unknown as IssueDetail;

const state = vi.hoisted(() => ({
  openLink: vi.fn(async () => {}),
  comment: vi.fn(async (_value: unknown): Promise<AsyncResult.AsyncResult<void, string>> =>
    AsyncResult.success(undefined),
  ),
  setState: vi.fn(async (_value: unknown): Promise<AsyncResult.AsyncResult<void, string>> =>
    AsyncResult.success(undefined),
  ),
  update: vi.fn(async (_value: unknown): Promise<AsyncResult.AsyncResult<void, string>> =>
    AsyncResult.success(undefined),
  ),
}));

vi.mock(import("~/browser/useOpenLink"), () => ({ useOpenLink: () => state.openLink }));
vi.mock(import("~/state/use-atom-command"), async (original) => {
  const actual = await original();
  const { issueEnvironment } = await import("~/state/issues");
  return {
    useAtomCommand: ((command, options) =>
      command.label === issueEnvironment.comment.label
        ? state.comment
        : command.label === issueEnvironment.update.label
          ? state.update
          : command.label === issueEnvironment.setState.label
            ? state.setState
            : actual.useAtomCommand(command, options)) as typeof actual.useAtomCommand,
  };
});
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/issues"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const actual = await original();
  const detailAtom = Atom.make(AsyncResult.success(detail));
  const serviceDeskDetail = {
    ...detail,
    tracker: "jira",
    host: "example.atlassian.net",
    scope: "SUP",
    key: "SUP-12",
    displayKey: "SUP-12",
    url: "https://example.atlassian.net/browse/SUP-12",
    capabilities: { ...detail.capabilities, comment: true },
    viewerPermissions: { ...detail.viewerPermissions, comment: true },
    commentAudiences: true,
  };
  const serviceDeskAtom = Atom.make(AsyncResult.success(serviceDeskDetail));
  const otherIssueAtom = Atom.make(
    AsyncResult.success({
      ...serviceDeskDetail,
      key: "SUP-13",
      displayKey: "SUP-13",
      url: "https://example.atlassian.net/browse/SUP-13",
    }),
  );
  const candidatesAtom = Atom.make(
    AsyncResult.success({
      labels: [
        { name: "bug", color: "d73a4a", description: null },
        { name: "docs", color: "0075ca", description: null },
      ],
      assignees: [
        { id: "1", login: "alice", name: null, avatarUrl: null },
        { id: "2", login: "bob", name: null, avatarUrl: null },
      ],
      truncated: false,
    }),
  );
  const allowed = Atom.make(true);
  return {
    ...actual,
    issueEnvironment: {
      ...actual.issueEnvironment,
      detail: (({ input }: { input: { key: string } }) =>
        input.key === "SUP-12"
          ? serviceDeskAtom
          : input.key === "SUP-13"
            ? otherIssueAtom
            : detailAtom) as never,
      candidates: (() => candidatesAtom) as never,
      comment: { ...actual.issueEnvironment.comment, permissionAtom: () => allowed },
    },
  };
});
import { IssueDetailPanel } from "./IssueDetailPanel";

const reference = {
  projectId: "project-1" as never,
  tracker: "github" as never,
  scope: "owner/repo",
  key: "7",
};

function setComments(comments: IssueDetail["comments"]) {
  state.openLink.mockClear();
  (detail as { comments: unknown }).comments = comments;
}

describe("IssueDetailPanel", () => {
  it("returns focus to Edit title after submitting the title", async () => {
    setComments([]);
    state.update.mockClear();
    await using _screen = await render(
      <IssueDetailPanel environmentId={"env-1" as never} reference={reference} />,
    );
    const editTitleButton = page.getByRole("button", { name: "Edit title" });
    const input = page.getByRole("textbox", { name: "Issue title" });
    for (const title of [null, "", "Renamed issue"]) {
      await act(() => (editTitleButton.element() as HTMLElement).click());
      await expect.element(input).toHaveFocus();
      if (title !== null) {
        await userEvent.clear(input);
        if (title) await userEvent.type(input, title);
      }
      await userEvent.keyboard("{Enter}");
      await expect.element(input).not.toBeInTheDocument();
      await expect.element(editTitleButton).toHaveFocus();
    }
    expect(state.update).toHaveBeenCalledOnce();
    expect(state.update).toHaveBeenCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ title: "Renamed issue" }) }),
    );
  });

  it("leaves focus alone when it moved elsewhere while the title saved", async () => {
    setComments([]);
    const saved = Promise.withResolvers<AsyncResult.AsyncResult<void, string>>();
    state.update.mockClear().mockImplementationOnce(() => saved.promise);
    await using _screen = await render(
      <IssueDetailPanel environmentId={"env-1" as never} reference={reference} />,
    );
    const input = page.getByRole("textbox", { name: "Issue title" });
    const editDescriptionButton = page.getByRole("button", { name: "Edit description" });
    await act(() =>
      (page.getByRole("button", { name: "Edit title" }).element() as HTMLElement).click(),
    );
    await userEvent.clear(input);
    await userEvent.type(input, "Renamed issue");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(state.update).toHaveBeenCalledOnce());
    await act(() => (editDescriptionButton.element() as HTMLElement).focus());

    await act(async () => saved.resolve(AsyncResult.success(undefined)));
    await expect.element(input).not.toBeInTheDocument();
    await expect.element(editDescriptionButton).toHaveFocus();
  });

  it("keeps an unsent draft and its audience across issues until it posts", async () => {
    state.comment.mockClear();
    state.comment.mockResolvedValueOnce(AsyncResult.failure(Cause.fail("Try again")));
    const panel = (key: string) => (
      <IssueDetailPanel
        key={key}
        environmentId={EnvironmentId.make("draft-env")}
        reference={{ ...reference, tracker: "jira" as never, scope: "SUP", key }}
      />
    );
    const body = "The billing portal is available again.";
    await using screen = await render(panel("SUP-12"));
    const field = screen.getByRole("textbox", { name: "Add a comment" });
    const send = screen.getByRole("button", { name: "Comment", exact: true });
    const internal = screen.getByRole("button", { name: "Internal note" });
    const reply = screen.getByRole("button", { name: "Reply to customer" });

    await userEvent.fill(field, body);
    await userEvent.keyboard("{Control>}{Alt>}{Enter}{/Alt}{/Control}");
    expect(state.comment).not.toHaveBeenCalled();
    await internal.click();
    await page.getByRole("menuitemradio", { name: "Reply to customer" }).click();

    await screen.rerender(panel("SUP-13"));
    await expect.element(field).toHaveValue("");
    await expect.element(internal).toBeInTheDocument();

    await screen.rerender(panel("SUP-12"));
    await expect.element(field).toHaveValue(body);
    await expect.element(reply).toBeInTheDocument();
    await send.click();
    await expect.element(send).toBeEnabled();
    await expect.element(field).toHaveValue(body);

    await send.click();
    await expect.element(field).toHaveValue("");
    await expect.element(field).toHaveFocus();
    await expect.element(internal).toBeInTheDocument();
    expect(state.comment).toHaveBeenLastCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ body, audience: "public" }) }),
    );
  });

  describe("in the new design's frame", () => {
    const panel = (key: string | null, tracker = "jira", scope = "SUP") => (
      <NewDesignFrame>
        {key === null ? null : (
          <IssueDetailPanel
            key={key}
            onPage
            environmentId={EnvironmentId.make("framed-env")}
            reference={{ ...reference, tracker: tracker as never, scope, key }}
          />
        )}
      </NewDesignFrame>
    );

    it("keeps an unsent comment and who may read it while another page is open", async () => {
      state.comment.mockClear();
      await using screen = await render(panel("SUP-12"));
      const field = screen.getByRole("textbox", { name: "Add a comment" });
      await userEvent.fill(field, "Half a sentence");
      await screen.getByRole("button", { name: "Internal note" }).click();
      await page.getByRole("menuitemradio", { name: "Reply to customer" }).click();

      await screen.rerender(panel(null));
      await expect.element(field).not.toBeInTheDocument();
      await screen.rerender(panel("SUP-12"));
      await expect.element(field).toHaveValue("Half a sentence");
      await expect
        .element(screen.getByRole("button", { name: "Reply to customer" }))
        .toBeInTheDocument();

      (field.element() as HTMLElement).focus();
      await userEvent.keyboard("{Control>}{Enter}{/Control}");
      await expect.element(field).toHaveValue("");
      expect(state.comment).toHaveBeenLastCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({ body: "Half a sentence", audience: "public" }),
        }),
      );
    });

    it("renames the issue, moves it and takes a label off", async () => {
      state.update.mockClear();
      Object.assign(detail, {
        labels: [
          { name: "bug", color: "d73a4a", description: null },
          { name: "docs", color: "0075ca", description: null },
        ],
        states: [
          { name: "Open", category: "open" },
          { name: "Closed", category: "closed" },
        ],
        viewerPermissions: { ...detail.viewerPermissions, setState: true },
      });
      const sent = () => state.update.mock.lastCall?.[0];
      try {
        await using screen = await render(panel("7", "github", "owner/repo"));
        await screen.getByRole("button", { name: "Edit title" }).click();
        const title = screen.getByRole("textbox", { name: "Issue title" });
        await userEvent.fill(title, "Renamed issue");
        await userEvent.keyboard("{Enter}");
        await vi.waitFor(() => expect(sent()).toMatchObject({ input: { title: "Renamed issue" } }));
        await screen.getByRole("button", { name: "Remove the label bug" }).click();
        await vi.waitFor(() => expect(sent()).toMatchObject({ input: { labels: ["docs"] } }));
        await screen.getByRole("button", { name: /^Status: / }).click();
        await page.getByRole("menuitemradio", { name: "Closed" }).click();
        await vi.waitFor(() =>
          expect(state.setState).toHaveBeenCalledWith(
            expect.objectContaining({ input: expect.objectContaining({ state: "Closed" }) }),
          ),
        );
      } finally {
        Object.assign(detail, {
          labels: [],
          states: [],
          viewerPermissions: { ...detail.viewerPermissions, setState: false },
        });
      }
    });
  });
});
