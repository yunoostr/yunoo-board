import type { ChildThreadApproval } from "@yunoo/client-runtime/state/thread-requests";
import { BotId, EnvironmentId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({ respond: vi.fn(), approvalsAtom: null as unknown }));

vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));
vi.mock("../../state/threads", async (original) => ({
  ...(await original<typeof import("../../state/threads")>()),
  childThreadApprovalsAtom: () => state.approvalsAtom,
  threadEnvironment: { respondToApproval: {} },
}));

import { ChildThreadApprovals } from "./ChildThreadApprovals";

function setup() {
  state.respond.mockReset();
  state.respond
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Child environment offline"))))
    .mockResolvedValueOnce(AsyncResult.success(undefined));
  const thread = {
    environmentId: EnvironmentId.make("child-env"),
    threadId: ThreadId.make("child"),
  };
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
    {
      thread,
      title: "Compile task",
      approval: {
        requestId: RuntimeRequestId.make("approval"),
        requestKind: "command",
        detail: "Run compiler",
        createdAt: "2026-11-01T00:00:00.000Z",
        responseCapability: "live",
      },
    },
  ]);
  return thread;
}

it("shows a failed decision and clears the error when the user retries", async () => {
  const thread = setup();
  await using screen = await render(<ChildThreadApprovals threadRef={thread} />);
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Child environment offline");
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it("shows a bot's call to an app as its card, and answers with it", async () => {
  const thread = setup();
  const requestId = RuntimeRequestId.make("app-approval");
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
    {
      thread,
      title: "Send the quote",
      approval: {
        requestId,
        requestKind: "mcp-elicitation",
        detail: "The whole call in one text",
        createdAt: "2026-11-01T00:00:00.000Z",
        responseCapability: "live",
        appCall: {
          bot: { id: BotId.make("plume"), name: "Plume" },
          askers: [],
          app: { slug: "gmail", name: "Gmail" },
          account: { label: "dana@example.com" },
          tool: { name: "GMAIL_SEND_EMAIL", title: "Send Email", kind: "write" },
          arguments: { recipient_email: "sophie@example.com" },
        },
      },
    },
  ]);
  await using screen = await render(<ChildThreadApprovals threadRef={thread} />);
  const card = screen.getByRole("group", { name: "Plume wants to send an email" });
  await expect.element(card.getByText("sophie@example.com")).toBeVisible();
  expect(screen.container.textContent).not.toContain("The whole call in one text");
  await card.getByRole("button", { name: "Refuse" }).click();
  expect(state.respond).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: { threadId: thread.threadId, requestId, decision: "decline" },
  });
  await expect.element(card.getByRole("alert")).toHaveTextContent("Child environment offline");
});

it("only refuses a request whose text has not arrived, and allows it a moment after it has", async () => {
  const thread = setup();
  state.respond.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  const requestId = RuntimeRequestId.make("early");
  const written: ChildThreadApproval["approval"] = {
    requestId,
    requestKind: "command",
    createdAt: "2026-11-01T00:00:00.000Z",
    responseCapability: "live",
  };
  const show = (approval: ChildThreadApproval["approval"]) => {
    state.approvalsAtom = Atom.make([{ thread, title: "Compile task", approval }]);
    return <ChildThreadApprovals threadRef={{ ...thread }} />;
  };
  await using screen = await render(show({ ...written, detailPending: true }));
  await expect
    .element(screen.getByText("The text of this request has not arrived yet."))
    .toBeVisible();
  expect(
    screen
      .getByRole("button")
      .elements()
      .map((button) => button.textContent),
  ).toEqual(["Decline"]);
  await screen.getByRole("button", { name: "Decline" }).click();
  const input = { threadId: thread.threadId, requestId };
  expect(state.respond.mock.calls).toEqual([
    [{ environmentId: thread.environmentId, input: { ...input, decision: "decline" } }],
  ]);
  state.respond.mockClear();

  using clock = vi.spyOn(performance, "now").mockReturnValue(1_000_000);
  await screen.rerender(show({ ...written, detail: "Run compiler" }));
  const approve = screen.getByRole("button", { name: "Approve", exact: true });
  await expect.element(approve).toBeEnabled();
  (approve.element() as HTMLElement).click();
  expect(state.respond).not.toHaveBeenCalled();
  clock.mockReturnValue(1_000_500);
  (approve.element() as HTMLElement).click();
  expect(state.respond.mock.calls).toEqual([
    [{ environmentId: thread.environmentId, input: { ...input, decision: "accept" } }],
  ]);
});
