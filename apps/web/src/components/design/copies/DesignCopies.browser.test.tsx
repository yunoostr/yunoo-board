import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import { type DesignElement, type DesignOperation, EnvironmentId } from "@yunoo/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { ToastProvider } from "~/components/ui/toast";

import { fileOf } from "../../../../test/designFile";
import { render } from "../../../../test/render";
import { DesignEditor } from "../DesignEditor";

const server = vi.hoisted(() => ({ hasComponents: true }));
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({
      environment: {
        capabilities: { designLibrary: true, designComponents: server.hasComponents },
      },
    }),
  }),
}));

const words = (text: string) => ({ runs: { base: { order: "a0", text } } });
const fill = (color: string) => ({ fills: { base: { order: "a0", kind: "solid", color } } });
const DRAWN = fileOf(
  [
    "card",
    "page",
    "frame",
    { x: 0, y: 0, width: 200, height: 80, name: "Card", role: "component", ...fill("#ffffff") },
  ],
  [
    "title",
    "card",
    "text",
    { x: 10, y: 10, width: 120, height: 24, name: "Title", ...words("Bowl") },
  ],
  ["mug", "page", "instance", { component: "card", x: 260, y: 0 }],
  ["plain", "page", "frame", { x: 0, y: 140, width: 120, height: 60, name: "Plain" }],
);

const sent = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
let files = 0;
/** The editor on a file that takes what it is sent. */
function Edited({ fileKey }: { readonly fileKey: string }) {
  const [elements, setElements] = useState<ReadonlyMap<string, DesignElement>>(DRAWN);
  return (
    <ToastProvider>
      <div style={{ display: "flex", width: 1150, height: 640 }}>
        <DesignEditor
          // Its own each time: where a page was left is kept by environment and page.
          environmentId={EnvironmentId.make(fileKey)}
          fileKey={fileKey}
          design={{
            file: { format: 3, revision: 1, elements, batches: [] },
            elements,
            failure: null,
            error: null,
            refresh: () => {},
            change: (operations) => {
              sent(operations);
              setElements((now) => withDesignOperations(now, operations));
            },
            canUndo: false,
            canRedo: false,
            turn: () => null,
          }}
          readOnly={false}
          maximized
          onToggleMaximized={() => {}}
        />
      </div>
    </ToastProvider>
  );
}
async function open(hasComponents = true) {
  server.hasComponents = hasComponents;
  sent.mockClear();
  await page.viewport(1280, 720);
  const screen = await render(<Edited fileKey={`copies-${++files}`} />);
  await expect.poll(() => drawn("mug")).not.toBeNull();
  return screen;
}
/** On the page: the library draws the components too. */
const drawn = (id: string) =>
  document.querySelector<HTMLElement>(`[role="application"] [data-design-element="${id}"]`)!;
const select = (id: string) => page.elementLocator(drawn(id)).click({ force: true });
/** By its name: a press in a frame that holds something starts an area. */
const selectFrame = async (id: string) => {
  const label = () => document.querySelector(`[data-design-label="${id}"]`);
  await page.elementLocator(label()!).click({ force: true });
  await expect.poll(() => label()?.getAttribute("aria-pressed")).toBe("true");
};
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
const title = page.getByRole("textbox", { name: "Title", exact: true });

it("gives a copy a text of its own, which stays when the original changes", async () => {
  await using _ = await open();
  expect(drawn("mug").textContent).toContain("Bowl");
  await select("mug");
  await title.fill("Mug");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => drawn("mug").textContent).toContain("Mug");
  expect(drawn("card").textContent).toContain("Bowl");
  expect(sent.mock.calls).toHaveLength(1);
  expect(sent.mock.calls[0]![0]).toMatchObject([{ type: "update", id: "mug" }]);

  await button("See the original").click();
  await expect.element(page.getByRole("region", { name: "Linked copy" })).not.toBeInTheDocument();
  await select("mug");
  await button("More actions for the copy").click();
  await page.getByRole("menuitem", { name: /original’s settings/ }).click();
  await expect.poll(() => drawn("mug").textContent).toContain("Bowl");
});

it("detaches a copy without a change of what is seen", async () => {
  await using _ = await open();
  const before = drawn("mug").getBoundingClientRect();
  await select("mug");
  await button("Detach").click();
  await expect.poll(() => drawn("mug")).toBeNull();
  const [, frame] = sent.mock.calls[0]![0];
  const after = drawn(frame!.id);
  expect(after.textContent).toContain("Bowl");
  expect(after.getBoundingClientRect()).toEqual(before);
});

it("puts a copy down from the library, and refuses one inside its own original", async () => {
  await using _ = await open();
  await button("Library").click();
  await button("Insert Card").click();
  expect(sent.mock.calls).toHaveLength(1);
  expect(sent.mock.calls[0]![0].at(-1)).toMatchObject({
    type: "create",
    elementType: "instance",
    parentId: "page",
    props: { component: "card" },
  });

  const data = new DataTransfer();
  data.setData("application/x-yunoo-component", "card");
  const over = drawn("card").getBoundingClientRect();
  const at = { clientX: over.x + over.width - 10, clientY: over.y + over.height - 10 };
  drawn("card").dispatchEvent(
    new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data, ...at }),
  );
  await expect.element(page.getByText("A component cannot hold itself")).toBeVisible();
  expect(sent.mock.calls).toHaveLength(1);
});

it("says that the copies stay when their original is deleted, and puts it back", async () => {
  await using _ = await open();
  await selectFrame("card");
  await userEvent.keyboard("{Delete}");
  await expect.element(page.getByText("The copies stay as they are")).toBeVisible();
  expect(drawn("card")).toBeNull();
  expect(drawn("mug").textContent).toContain("Bowl");
  await select("mug");
  await button("Restore the original").click();
  await expect.poll(() => drawn("card")).not.toBeNull();
});

it("makes a component of what is selected, for a server that has them", async () => {
  {
    await using _ = await open();
    await selectFrame("plain");
    await userEvent.keyboard("{Control>}{Alt>}k{/Alt}{/Control}");
    await expect.poll(() => sent.mock.calls.length).toBe(1);
    expect(sent.mock.calls[0]![0]).toMatchObject([
      { type: "update", id: "plain", props: { role: "component" } },
    ]);
  }
  await using _ = await open(false);
  await selectFrame("plain");
  await userEvent.keyboard("{Control>}{Alt>}k{/Alt}{/Control}");
  expect(sent.mock.calls).toHaveLength(0);
});

it("adds a state, gives it to a copy with its text, and asks what to show when it is deleted", async () => {
  await using _ = await open();
  await select("mug");
  await title.fill("Mug");
  await userEvent.keyboard("{Enter}");
  await selectFrame("card");
  await button("Add a state").click();
  const name = page.getByRole("textbox", { name: "Name of the state State 2" });
  await name.fill("Sold");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("textbox", { name: "Name of the state Sold" }))
    .toBeInTheDocument();

  await select("mug");
  const state = page.getByRole("combobox", { name: "State", exact: true });
  await expect.element(state).toHaveTextContent("Normal");
  await state.click();
  await page.getByRole("option", { name: "Sold" }).click();
  await expect.element(state).toHaveTextContent("Sold");
  expect(drawn("mug").textContent).toContain("Mug");

  await button("See the original").click();
  await button("Delete the state Sold").click();
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog).toMatchTextContent(/1 copy shows it\./);
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  await select("mug");
  await expect.element(title).toHaveValue("Mug");
  await expect.element(state).not.toBeInTheDocument();
});
