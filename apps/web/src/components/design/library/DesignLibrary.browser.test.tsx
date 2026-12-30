import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import {
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  EnvironmentId,
} from "@yunoo/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import { DesignEditor } from "../DesignEditor";

const server = vi.hoisted(() => ({ hasLibrary: true }));
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({ environment: { capabilities: { designLibrary: server.hasLibrary } } }),
  }),
}));

type Props = DesignElement["props"];
const element = (id: string, type: string, parent: string | null, props: Props): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parent === null ? null : DesignElementId.make(parent),
  order: "a0",
  type,
  version: 1,
  props,
});
const box = { y: 0, width: 200, height: 120 };
const clay = { base: { order: "a0", kind: "solid", color: "#000000", colorId: "clay" } };
const DRAWN = [
  element("page", "page", null, { name: "Page" }),
  element("day", "frame", "page", { ...box, x: 0, fills: clay }),
  element("night", "frame", "page", { ...box, x: 260, fills: clay, colorMode: "dark" }),
  element("note", "text", "page", {
    x: 0,
    y: 160,
    width: 200,
    height: 40,
    runs: { base: { order: "a0", text: "Pottery on Tuesdays" } },
    fontSize: 24,
    fontWeight: 700,
  }),
  element("clay", "color", "library", { name: "Clay", light: "#c2572f", dark: "#ffb08a" }),
];

const sent = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
let files = 0;
/** The editor on a file that takes what it is sent. */
function Edited({ fileKey }: { readonly fileKey: string }) {
  const [elements, setElements] = useState<ReadonlyMap<string, DesignElement>>(
    () => new Map(DRAWN.map((each) => [each.id as string, each])),
  );
  return (
    <div style={{ display: "flex", width: 1150, height: 640 }}>
      <DesignEditor
        environmentId={EnvironmentId.make("here")}
        fileKey={fileKey}
        design={{
          file: { format: 2, revision: 1, elements, batches: [] },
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
  );
}
async function open(hasLibrary = true) {
  server.hasLibrary = hasLibrary;
  sent.mockClear();
  await page.viewport(1280, 720);
  const screen = await render(<Edited fileKey={`library-${++files}`} />);
  await expect.poll(() => drawn("note")).not.toBeNull();
  return screen;
}
const drawn = (id: string) => document.querySelector<HTMLElement>(`[data-design-element="${id}"]`)!;
const select = (id: string) => page.elementLocator(drawn(id)).click({ force: true });
const paintOf = (id: string) =>
  /rgb\([^)]*\)/.exec(getComputedStyle(drawn(id)).backgroundImage)?.[0];
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
const openLibrary = () => button("Library").click();
const propsSent = () =>
  sent.mock.calls
    .at(-1)![0]
    .map((operation) =>
      operation.type === "update" ? [operation.id as string, operation.props] : operation.type,
    );

it("shows a saved color as its frame does, and changes it everywhere at once", async () => {
  await using _ = await open();
  expect([paintOf("day"), paintOf("night")]).toEqual(["rgb(194, 87, 47)", "rgb(255, 176, 138)"]);
  await openLibrary();
  await button("Clay").click();
  const settings = page.getByRole("dialog");
  await settings.getByRole("textbox", { name: "Color", exact: true }).fill("#336699");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => paintOf("day")).toBe("rgb(51, 102, 153)");
  expect(paintOf("night")).toBe("rgb(255, 176, 138)");
  expect(sent.mock.calls).toHaveLength(1);
  expect(propsSent()).toEqual([["clay", { light: "#336699" }]]);
  // Its dark value is another one, and can go back to that of the light.
  await settings.getByRole("button", { name: "Dark" }).click();
  await settings.getByRole("button", { name: "Same as light" }).click();
  await expect.poll(() => paintOf("night")).toBe("rgb(51, 102, 153)");
});

it("keeps the look of what used a color that is deleted", async () => {
  await using _ = await open();
  await openLibrary();
  await button("Clay").click();
  await button("Delete Clay").click();
  await expect.element(button("Clay")).not.toBeInTheDocument();
  expect([paintOf("day"), paintOf("night")]).toEqual(["rgb(194, 87, 47)", "rgb(255, 176, 138)"]);
});

it("saves the color of an element under a name, in one change with the element", async () => {
  await using _ = await open();
  await select("day");
  await button(/^Fill, Clay/).click();
  const settings = page.getByRole("dialog");
  await expect
    .element(settings.getByRole("button", { name: "Clay" }))
    .toHaveAttribute("aria-pressed", "true");
  await settings.getByRole("textbox", { name: "Color", exact: true }).fill("#112233");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(settings.getByRole("button", { name: "Clay" }))
    .toHaveAttribute("aria-pressed", "false");
  await settings.getByRole("button", { name: "Save this one" }).click();
  await expect.element(settings.getByRole("button", { name: "Color 2" })).toBeVisible();
  expect(sent.mock.calls).toHaveLength(2);
  const [made, used] = sent.mock.calls[1]![0];
  expect(made).toMatchObject({ type: "create", parentId: "library", elementType: "color" });
  expect(used).toMatchObject({
    type: "update",
    props: { fills: { base: { color: "#112233", colorId: made!.id } } },
  });
  // Another one takes its place.
  await settings.getByRole("button", { name: "Clay" }).click();
  await expect.poll(() => paintOf("day")).toBe("rgb(194, 87, 47)");
});

it("shows the other colors in a frame that is turned dark", async () => {
  await using _ = await open();
  await select("day");
  const mode = page.getByRole("group", { name: "Colors of the frame" });
  await mode.getByRole("button", { name: "Dark" }).click();
  await expect.poll(() => paintOf("day")).toBe("rgb(255, 176, 138)");
  await mode.getByRole("button", { name: "Light" }).click();
  await expect.poll(() => paintOf("day")).toBe("rgb(194, 87, 47)");
  expect(propsSent()).toEqual([["day", { colorMode: null }]]);
});

it("writes a text as a saved style until one of its letters' settings is chosen", async () => {
  await using _ = await open();
  await select("note");
  const styles = page.getByRole("combobox", { name: "Text style" });
  await styles.click();
  await page.getByRole("option", { name: "Save as a style" }).click();
  await expect.element(styles).toHaveTextContent("Style 1");
  expect(sent.mock.calls).toHaveLength(1);
  expect(sent.mock.calls[0]![0]).toMatchObject([
    { type: "create", elementType: "text-style", props: { fontSize: 24, fontWeight: 700 } },
    { type: "update", id: "note" },
  ]);

  await openLibrary();
  await button(/^Style 1/).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Size of the letters" }).fill("40");
  await userEvent.keyboard("{Enter}");
  const sizeOf = () => getComputedStyle(drawn("note").querySelector("div")!).fontSize;
  await expect.poll(sizeOf).toBe("40px");
  await userEvent.keyboard("{Escape}");
  // While it closes, the settings of the style have a field of the same name.
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

  await select("note");
  await page.getByRole("textbox", { name: "Size of the letters" }).fill("30");
  await userEvent.keyboard("{Enter}");
  await expect.element(styles).toHaveTextContent("No saved style");
  await expect.poll(sizeOf).toBe("30px");
});

it("shows no library for a server that has none", async () => {
  await using _ = await open(false);
  await expect.element(button("Library")).not.toBeInTheDocument();
  await select("day");
  await expect
    .element(page.getByRole("group", { name: "Colors of the frame" }))
    .not.toBeInTheDocument();
});
