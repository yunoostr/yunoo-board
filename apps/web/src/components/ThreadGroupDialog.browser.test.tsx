import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../index.css";
import { render } from "../../test/render";

const state = vi.hoisted(() => ({
  threads: [] as ReadonlyArray<object>,
  /** Every command the dialog sends, by its atom. */
  sent: [] as Array<{ readonly command: object; readonly input: object }>,
}));
vi.mock(import("../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadShells: () => state.threads as never,
  useDelegatedUnderParent: () => new Set<string>(),
}));
vi.mock(import("../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: ((command: object) => async (input: object) => {
    state.sent.push({ command, input });
    return AsyncResult.success(undefined);
  }) as never,
}));

import { threadEnvironment } from "../state/threads";
import { openThreadGroupDialog, ThreadGroupDialogHost } from "./ThreadGroupDialog";

const group = { id: "pay", name: "Payment" };
const thread = (id: string, fields: object = {}) =>
  ({
    id,
    environmentId: "primary",
    archivedAt: null,
    group,
    lineage: {},
    source: {},
    ...fields,
  }) as unknown as EnvironmentThreadShell;

it("ungroups every thread of the group, and does nothing else to them", async () => {
  const running = thread("cart", { runtime: { status: "running" } });
  const settled = thread("taxes", { settledOverride: "settled" });
  state.threads = [running, settled, thread("other", { group: { id: "other", name: "Other" } })];
  state.sent = [];
  await using _screen = await render(<ThreadGroupDialogHost />);
  openThreadGroupDialog({ kind: "dissolve", group, threads: [running] });
  await expect
    .element(page.getByText("Only the group goes away. Its threads stay, and those at work go on."))
    .toBeInTheDocument();
  await page.getByRole("button", { name: "Ungroup threads" }).click();
  await vi.waitFor(() => expect(state.sent).toHaveLength(2));
  expect(state.sent).toEqual(
    ["cart", "taxes"].map((threadId) => ({
      command: threadEnvironment.setGroup,
      input: { environmentId: "primary", input: { threadId, group: null, expectedGroup: group } },
    })),
  );
});
