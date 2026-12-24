import {
  type Automation,
  AutomationConflictError,
  type AutomationGraph,
  AutomationId,
  type AutomationUpdateDraftInput,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

/** The automation as its server has it: a save on an older revision is a conflict. */
const server = vi.hoisted(() => ({
  graph: { trigger: { type: "manual" }, steps: [], links: [] } as AutomationGraph,
  revision: 1,
  saves: [] as Array<number>,
  /** Set, a save waits for it: a slow server. */
  held: null as Promise<void> | null,
}));

const automation = (): Automation => ({
  id: AutomationId.make("a1"),
  name: "Rapport du lundi",
  enabled: false,
  publishedVersion: null,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  draft: {
    graph: server.graph,
    revision: server.revision,
    updatedAt: "2026-12-20T09:00:00.000Z",
    problems: [],
  },
  published: null,
});

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand:
    (command: { readonly label: string }) =>
    async (call: { readonly input: AutomationUpdateDraftInput }) => {
      if (command.label.endsWith(":read")) return AsyncResult.success(automation());
      if (!command.label.endsWith(":update-draft")) throw new Error(command.label);
      await server.held;
      server.saves.push(call.input.revision);
      if (call.input.revision !== server.revision) {
        return AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "draft" })));
      }
      server.graph = call.input.graph ?? server.graph;
      server.revision += 1;
      return AsyncResult.success(automation());
    },
}));

import { AutomationEditor } from "./AutomationEditor";

const editor = () => <AutomationEditor environmentId={"mac" as EnvironmentId} automationId="a1" />;

const addNotify = async () => {
  const adds = page.getByRole("button", { name: "Add a step here" });
  await userEvent.click(adds.last());
  await userEvent.click(page.getByRole("button", { name: "Notify me" }));
};

const freshServer = () => {
  server.graph = { trigger: { type: "manual" }, steps: [], links: [] };
  server.revision = 1;
  server.saves = [];
  server.held = null;
};

it("left within the half second, sends the change at once", async () => {
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  await screen.unmount();
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(1));
});

it("left and opened again at once while a save is slow, loses nothing and conflicts with nothing", async () => {
  freshServer();
  const slow = Promise.withResolvers<void>();
  server.held = slow.promise;
  {
    await using first = await render(editor());
    await addNotify();
    await first.unmount();
  }
  await using second = await render(editor());
  // It opens once the save has its answer, on the step that save carried.
  await expect.element(second.getByRole("button", { name: /Notify me/ })).not.toBeInTheDocument();
  slow.resolve();
  await expect.element(second.getByRole("button", { name: /Notify me/ })).toBeVisible();
  await addNotify();
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(2), { timeout: 3_000 });
  expect(server.saves).toEqual([1, 2]);
  await expect
    .element(page.getByText("This automation was changed in another window."))
    .not.toBeInTheDocument();
});

it("changed in another window, erases nothing and says so", async () => {
  freshServer();
  await using screen = await render(editor());
  // Another window saves first.
  server.revision = 2;
  await addNotify();
  await expect
    .element(screen.getByText("This automation was changed in another window."))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Notify me/ })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(1));
});
