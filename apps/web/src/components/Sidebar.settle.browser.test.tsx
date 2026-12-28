import { createMemoryHistory } from "@tanstack/react-router";
import { type OrchestrationV2ThreadShell, ThreadId } from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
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

const member = (name: string, title: string, shell: Partial<OrchestrationV2ThreadShell> = {}) =>
  ({
    ...threadWithHistory(name, 1),
    title,
    shell: { group: { id: "shop", name: "Shop" }, ...shell },
  }) as FakeThread;
const working = { status: "running" } satisfies Partial<OrchestrationV2ThreadShell>;
const refusal = (name: string) =>
  `Thread ${ThreadId.make(name)} is still running. Stop it before settling.`;
const settles = () => dispatchedCommands().filter(({ type }) => type === "thread.settle");

it.each([
  {
    named: "names the only thread that still works",
    members: [member("cart", "Cart", working), member("photos", "Photos")],
    refused: ["cart"],
    says: "“Cart” is still working. It stays open.",
  },
  {
    named: "counts the threads that still work in one notice",
    members: [
      member("cart", "Cart", working),
      member("photos", "Photos"),
      member("payment", "Payment", working),
    ],
    refused: ["cart", "payment"],
    says: "2 threads are still working. They stay open.",
  },
])("$named when a group is settled", async ({ members, refused, says }) => {
  await page.viewport(1280, 800);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    sidebarMode: "threads",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  using _environment = installFakeEnvironment([threadWithHistory("other", 1), ...members], {
    acceptCommands: true,
    settings: { threadGroupsEnabled: true },
    holdCommand: (command) =>
      command.type === "thread.settle" && refused.includes(command.threadId),
  });
  const router = getRouter(createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/other`] }));
  await router.load();
  // AppRoot brings its own router.
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await page.getByRole("button", { name: "Group actions for Shop" }).click();
  await page.getByRole("menuitem", { name: "Settle group" }).click();
  await vi.waitFor(() => expect(settles()).toHaveLength(members.length));
  for (const name of refused) await rejectPendingCommand(refusal(name));

  await expect.element(page.getByText(says).first()).toBeVisible();
  expect(page.getByText(/still working/).elements()).toHaveLength(1);
  await expect.element(page.getByText(/before settling/)).not.toBeInTheDocument();
});
