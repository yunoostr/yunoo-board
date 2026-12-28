import { createMemoryHistory } from "@tanstack/react-router";
import {
  MessageId,
  type OrchestrationV2ThreadQueueHold,
  type OrchestrationV2ThreadShell,
  ThreadId,
} from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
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

const AT = "2026-12-28T10:00:00.000Z";
const id = (name: string) => ThreadId.make(name);

function queued(
  name: string,
  title: string,
  waitsFor: ReadonlyArray<FakeThread>,
  hold: OrchestrationV2ThreadQueueHold = {
    type: "threads",
    threadIds: waitsFor.map((thread) => thread.id),
  },
): FakeThread {
  return {
    id: id(name),
    title,
    runs: [],
    items: [],
    queue: {
      queuedAt: AT,
      waitsFor: waitsFor.map((thread) => ({ threadId: thread.id, title: thread.title })),
      hold,
      message: {
        messageId: MessageId.make(`${name}-prompt`),
        text: `Prompt of ${title}`,
        attachments: [],
      },
    },
  };
}
const started = (
  name: string,
  title: string,
  shell?: Partial<OrchestrationV2ThreadShell>,
): FakeThread => ({
  ...threadWithHistory(name, 1),
  title,
  ...(shell === undefined ? {} : { shell }),
});

const cart = started("cart", "Cart");
const payment = started("payment", "Card payment", {
  pendingRuntimeRequest: {
    kind: "user_input",
    createdAt: DateTime.makeUnsafe(AT),
  } as OrchestrationV2ThreadShell["pendingRuntimeRequest"],
});
const address = queued("address", "Addresses", [cart]);
const emails = queued("emails", "Emails", [address]);

async function open(thread: FakeThread, others: ReadonlyArray<FakeThread>, holdQueue = false) {
  await page.viewport(1280, 800);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const cleanup = new AsyncDisposableStack();
  cleanup.use(
    installFakeEnvironment([thread, ...others], {
      acceptCommands: true,
      holdCommand: (command) => holdQueue && command.type.startsWith("thread.queue."),
    }),
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  // AppRoot brings its own router.
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  return {
    path: () => router.state.location.pathname,
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  };
}
const banner = () => page.getByTestId("queued-thread");
const queueCommands = () =>
  dispatchedCommands().filter((command) => command.type.startsWith("thread.queue."));

it("shows the message a queued thread keeps, what it waits for and what comes next", async () => {
  await using app = await open(address, [cart, emails]);
  await expect.element(page.getByText("Prompt of Addresses")).toBeVisible();
  await expect
    .element(page.getByText("It starts by itself once you settle “Cart”.").first())
    .toBeInTheDocument();
  await expect.element(banner().getByRole("button", { name: "Emails Queued" })).toBeVisible();

  // Nothing can be written: the server refuses a message until the thread starts.
  await expect
    .element(page.getByText("Start this thread first to write in it").first())
    .toBeInTheDocument();
  await expect
    .element(page.getByRole("textbox", { name: "Message Addresses" }))
    .toHaveAttribute("contenteditable", "false");

  await banner().getByRole("button", { name: /^Cart/ }).click();
  await vi.waitFor(() => expect(app.path()).toBe(`/${ENVIRONMENT_ID}/cart`));
  await expect.element(page.getByText("Answer 0 for cart.")).toBeVisible();
});

it("starts once when Start now is double-clicked", async () => {
  await using _app = await open(address, [cart], true);
  await page.getByRole("button", { name: "Start now" }).dblClick();
  await expect.element(page.getByRole("button", { name: "Starting…" })).toBeDisabled();
  await vi.waitFor(() => expect(queueCommands()).not.toHaveLength(0));
  expect(queueCommands()).toEqual([
    expect.objectContaining({ type: "thread.queue.start", threadId: address.id }),
  ]);
  await rejectPendingCommand("This thread is archived. Unarchive it to start it.");
  await expect
    .element(page.getByText("This thread is archived. Unarchive it to start it."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start now" })).toBeEnabled();
});

it("leads to the question that holds it back in one click", async () => {
  const checkout = queued("checkout", "Checkout", [cart, payment]);
  await using app = await open(checkout, [cart, payment]);
  await expect
    .element(page.getByText("“Card payment” is waiting for your answer.").first())
    .toBeInTheDocument();
  await page.getByRole("button", { name: "Answer", exact: true }).click();
  await vi.waitFor(() => expect(app.path()).toBe(`/${ENVIRONMENT_ID}/payment`));
});

it("says a thread taken out of the queue will not start, and puts it back", async () => {
  const removed = queued("removed", "Addresses", [cart], { type: "removed" });
  await using _app = await open(removed, [cart, payment]);
  await expect.element(page.getByText("It will not start by itself.").first()).toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Start now" })).toBeVisible();
  await page.getByRole("button", { name: "Put back in the queue" }).click();
  const dialog = page.getByRole("dialog", { name: "This thread starts after" });
  await expect.element(dialog.getByRole("checkbox", { name: /Cart/ })).toBeChecked();
  await dialog.getByRole("checkbox", { name: /Card payment/ }).click();
  await dialog.getByRole("button", { name: "Put back in the queue" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(queueCommands()).toEqual([
    expect.objectContaining({
      type: "thread.queue.update",
      threadId: removed.id,
      waitsFor: [cart.id, payment.id],
    }),
  ]);
});

it("names the threads that would wait for each other before it asks the server", async () => {
  await using _app = await open(address, [cart, emails]);
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "This thread starts after" });
  await dialog.getByRole("checkbox", { name: /Emails/ }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect
    .element(dialog.getByRole("alert"))
    .toHaveTextContent(
      "These threads would wait for each other: “Addresses” → “Emails” → “Addresses”.",
    );
  await expect.element(dialog.getByRole("checkbox", { name: /Emails/ })).toBeChecked();
  // Had the refused choice been sent, it would come before this one.
  await dialog.getByRole("checkbox", { name: /Emails/ }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(queueCommands()).toEqual([
    expect.objectContaining({ type: "thread.queue.update", waitsFor: [cart.id] }),
  ]);
});

it("keeps the choice open with the server's words when it refuses", async () => {
  await using _app = await open(address, [cart, payment], true);
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "This thread starts after" });
  await dialog.getByRole("checkbox", { name: /Card payment/ }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await vi.waitFor(() => expect(queueCommands()).toHaveLength(1));
  await rejectPendingCommand("This thread already started.");
  await expect.element(dialog.getByRole("alert")).toHaveTextContent("This thread already started.");
  await expect.element(dialog.getByRole("checkbox", { name: /Card payment/ })).toBeChecked();
});

it("saves nothing when Enter is pressed in the search", async () => {
  const removed = queued("removed", "Addresses", [], { type: "removed" });
  const others = Array.from({ length: 9 }, (_, index) =>
    started(`other-${index}`, `Other ${index}`),
  );
  await using _app = await open(removed, [cart, ...others]);
  await page.getByRole("button", { name: "Put back in the queue" }).click();
  const dialog = page.getByRole("dialog", { name: "This thread starts after" });
  await dialog.getByRole("searchbox", { name: "Search threads" }).fill("Cart");
  await expect.poll(() => dialog.getByRole("checkbox").elements()).toHaveLength(1);
  await userEvent.keyboard("{Enter}");
  // Had Enter sent a command, it would come before this one.
  await dialog.getByRole("checkbox", { name: /Cart/ }).click();
  // On a choice, Enter still saves.
  await userEvent.keyboard("{Enter}");
  await expect.element(dialog).not.toBeInTheDocument();
  expect(queueCommands()).toEqual([
    expect.objectContaining({ type: "thread.queue.update", waitsFor: [cart.id] }),
  ]);
});
