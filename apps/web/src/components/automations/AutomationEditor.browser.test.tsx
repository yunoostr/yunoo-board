import {
  type Automation,
  AutomationConflictError,
  type AutomationGraph,
  AutomationId,
  type AutomationPublishInput,
  type AutomationSetEnabledInput,
  type AutomationUpdateDraftInput,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { useState } from "react";
import { AsyncResult } from "effect/reactivity";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render, type Screen } from "../../../test/render";
import {
  completeConfirmDialogClose,
  readConfirmDialogState,
  respondToConfirmDialog,
  subscribeConfirmDialogHost,
} from "../../confirmDialog";

/** The automation as its server has it: a save on an older revision is a conflict. */
const server = vi.hoisted(() => ({
  graph: { trigger: { type: "manual" }, steps: [], links: [] } as AutomationGraph,
  revision: 1,
  saves: [] as Array<number>,
  /** Set, a save waits for it: a slow server. */
  held: null as Promise<void> | null,
  /** Reads of each automation wait for this, when set. */
  reads: new Map<string, Promise<void>>(),
  published: null as AutomationGraph | null,
  version: null as number | null,
  enabled: false,
}));

const automation = (id = "a1"): Automation => ({
  id: AutomationId.make(id),
  name: id === "a1" ? "Rapport du lundi" : "Tri des issues",
  enabled: server.enabled,
  publishedVersion: server.version,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  draft: {
    graph: server.graph,
    revision: server.revision,
    updatedAt: "2026-12-20T09:00:00.000Z",
    problems: [],
  },
  published: server.published,
});

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand:
    (command: { readonly label: string }) =>
    async (call: {
      readonly input: AutomationUpdateDraftInput &
        Partial<AutomationPublishInput & AutomationSetEnabledInput>;
    }) => {
      if (command.label.endsWith(":read")) {
        await server.reads.get(call.input.id);
        return AsyncResult.success(automation(call.input.id));
      }
      if (command.label.endsWith(":publish")) {
        if (call.input.baseVersion !== server.version) {
          return AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "version" })));
        }
        if (call.input.revision !== server.revision) {
          return AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "draft" })));
        }
        server.published = server.graph;
        server.version = (server.version ?? 0) + 1;
        return AsyncResult.success(automation());
      }
      if (command.label.endsWith(":set-enabled")) {
        server.enabled = call.input.enabled ?? server.enabled;
        return AsyncResult.success(automation());
      }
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

const editor = (automationId = "a1") => (
  <AutomationEditor environmentId={"mac" as EnvironmentId} automationId={automationId} />
);

/** Opens a1, then a2 when asked, as a link from one automation to another does. */
function Switcher() {
  const [automationId, setAutomationId] = useState("a1");
  return (
    <>
      <button type="button" onClick={() => setAutomationId("a2")}>
        Open the other one
      </button>
      {editor(automationId)}
    </>
  );
}

/** Leaves by the breadcrumb, as a person does. */
const leave = () => userEvent.click(page.getByRole("link", { name: "Automations" }));
const pathOf = (screen: Screen) => screen.router?.state.location.pathname;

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
  server.reads = new Map();
  server.published = null;
  server.version = null;
  server.enabled = false;
};

/** The app's confirm dialog, answered "stay" each time: what it was asked, in order. */
const confirmHost = () => {
  const asked: Array<string> = [];
  const unsubscribe = subscribeConfirmDialogHost(() => {
    const state = readConfirmDialogState();
    if (state.status === "confirming") {
      asked.push(state.message);
      queueMicrotask(() => respondToConfirmDialog(false));
    } else if (state.status === "closing") queueMicrotask(completeConfirmDialogClose);
  });
  return { asked, [Symbol.dispose]: unsubscribe };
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

it("left while another window's change stands, asks first", async () => {
  freshServer();
  using host = confirmHost();
  await using screen = await render(editor());
  server.revision = 2;
  await addNotify();
  await expect
    .element(screen.getByText("This automation was changed in another window."))
    .toBeVisible();
  await leave();
  await vi.waitFor(() => expect(host.asked).toHaveLength(1));
  expect(pathOf(screen)).toBe("/");
});

it("left within the half second, waits for the save and asks only when it fails", async () => {
  freshServer();
  using host = confirmHost();
  {
    await using screen = await render(editor());
    await addNotify();
    await leave();
    await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations"));
    expect(server.graph.steps).toHaveLength(1);
    expect(host.asked).toEqual([]);
  }
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  // Another window saved in between: the save made on leaving is a conflict.
  server.revision = 5;
  await leave();
  await vi.waitFor(() => expect(host.asked).toHaveLength(1));
  expect(pathOf(screen)).toBe("/");
});

it("switched to another automation, never shows or changes the first one meanwhile", async () => {
  freshServer();
  const slowFirst = Promise.withResolvers<void>();
  server.reads.set("a1", slowFirst.promise);
  await using screen = await render(<Switcher />);
  await userEvent.click(screen.getByRole("button", { name: "Open the other one" }));
  await expect.element(screen.getByText("Tri des issues")).toBeVisible();
  slowFirst.resolve();
  await slowFirst.promise;
  // A change made after the first read came back: by then it would have taken the editor over.
  await addNotify();
  await expect.element(screen.getByText("Rapport du lundi")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Tri des issues")).toBeVisible();
});

it("kept after a refused Apply, turns on this window's version, not the other's", async () => {
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  await vi.waitFor(() => expect(server.revision).toBe(2));
  // The other window saves its own draft after this one.
  server.graph = {
    trigger: { type: "manual" },
    steps: [{ id: "other", title: "Other", type: "wait" }],
    links: [{ from: "trigger", to: "other" }],
  };
  server.revision = 3;
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect
    .element(screen.getByText("This automation was changed in another window."))
    .toBeVisible();
  expect(server.version).toBe(null);
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await vi.waitFor(() => expect(server.revision).toBe(4));
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await vi.waitFor(() => expect(server.version).toBe(1));
  expect(server.published?.steps.map((step) => step.type)).toEqual(["notify"]);
});
