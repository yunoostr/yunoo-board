import { createMemoryHistory } from "@tanstack/react-router";
import { ORCHESTRATION_V2_WS_METHODS, type OrchestrationV2Command } from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  answerRpc,
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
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

const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
const thread = (name: string) => ({
  ...threadWithHistory(name, 1),
  title: name,
  shell: { latestRunCompletedAt: AT, lastVisitedAt: AT, updatedAt: AT },
});
/** The list's rows in order; an unread one has an asterisk. */
const rows = () =>
  [...document.querySelectorAll<HTMLElement>("[data-thread-item]")].map(
    (row) =>
      row.dataset.threadItem!.split(":").at(-1)! + (row.outerHTML.includes(", Unread") ? "*" : ""),
  );
const hasTab = () => document.querySelector("[data-thread-tab=Cart]") !== null;

it.each([
  ["Archive thread", "thread.archive", "Failed to archive thread", ["Bowls", "Plates"]],
  ["Delete", "thread.delete", "Failed to delete thread", ["Bowls", "Plates"]],
  [
    "Mark unread",
    "thread.mark-unread",
    "Could not mark thread unread",
    ["Bowls", "Cart*", "Plates"],
  ],
] satisfies ReadonlyArray<[string, OrchestrationV2Command["type"], string, ReadonlyArray<string>]>)(
  "%s changes the open thread's row before the server answers, and back when it refuses",
  async (item, type, failure, changed) => {
    await page.viewport(1280, 800);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarMode: "threads",
      confirmThreadDelete: false,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    using _environment = installFakeEnvironment(["Bowls", "Cart", "Plates"].map(thread), {
      acceptCommands: true,
      holdCommand: (command) => command.type === type,
    });
    // A delete stops the thread's sessions first, and reads them for that.
    using _sessions = answerRpc(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, () =>
      Effect.succeed({ providerSessions: [] }),
    );
    const router = getRouter(createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/Cart`] }));
    await router.load();
    // AppRoot brings its own router.
    await using _app = await render(<AppRoot router={router} />, { router: false });
    await vi.waitFor(() => expect(rows().toSorted()).toEqual(["Bowls", "Cart", "Plates"]));
    const before = rows();
    await vi.waitFor(() => expect(hasTab()).toBe(true));

    await page
      .elementLocator(document.querySelector('[data-thread-item$="Cart"]')!)
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: item, exact: true }).click({ timeout: 5000 });
    await vi.waitFor(() => expect(rows().toSorted()).toEqual(changed));
    expect(hasTab()).toBe(type === "thread.mark-unread");
    await vi.waitFor(() =>
      expect(dispatchedCommands().map((command) => command.type)).toContain(type),
    );
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/Cart`);

    await rejectPendingCommand("The server said no.");
    await expect.element(page.getByText(failure).first()).toBeVisible();
    expect(rows()).toEqual(before);
    expect(hasTab()).toBe(true);
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/Cart`);
  },
);
