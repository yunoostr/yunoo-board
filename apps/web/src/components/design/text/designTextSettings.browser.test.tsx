import {
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  EnvironmentId,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import { DesignEditor } from "../DesignEditor";

type Props = DesignElement["props"];
const element = (id: string, type: string, parent: string | null, props: Props): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parent === null ? null : DesignElementId.make(parent),
  order: "a0",
  type,
  version: 1,
  props,
});
const words = (text: string) => ({ runs: { base: { order: "a0", text } } });
const sent = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
let files = 0;

/** A file with one text, which is selected. */
async function openText(props: Props) {
  sent.mockClear();
  await page.viewport(1280, 720);
  const elements = new Map(
    [
      element("page", "page", null, { name: "Page" }),
      element("note", "text", "page", { x: 0, y: 0, width: 200, height: 60, ...props }),
    ].map((each) => [each.id as string, each]),
  );
  const screen = await render(
    <div style={{ display: "flex", width: 1150, height: 600 }}>
      <DesignEditor
        environmentId={EnvironmentId.make("here")}
        fileKey={`text-${++files}`}
        design={{
          file: { format: 1, revision: 1, elements, batches: [] },
          elements,
          failure: null,
          error: null,
          refresh: () => {},
          change: (operations) => sent(operations),
          canUndo: false,
          canRedo: false,
          turn: () => null,
        }}
        readOnly={false}
        maximized
        onToggleMaximized={() => {}}
      />
    </div>,
  );
  await expect.poll(() => document.querySelector('[data-design-element="note"]')).not.toBeNull();
  await note().click({ force: true });
  return screen;
}
const note = () => page.elementLocator(document.querySelector('[data-design-element="note"]')!);
const choices = (name: string) => page.getByRole("combobox", { name, exact: true });
const lastProps = () => {
  const operations = sent.mock.calls.at(-1)?.[0] ?? [];
  expect(operations).toMatchObject([{ type: "update", id: "note" }]);
  return (operations[0] as { props: Props }).props;
};
const isRead = (name: string) =>
  [...document.fonts].some(
    ({ family, status }) => family.replace(/["']/g, "") === name && status === "loaded",
  );

it("reads a font once it is chosen, and saves the size the text takes in it", async () => {
  await using _ = await openText({ ...words("Low tide"), grow: "width", fontWeight: 700 });
  await expect.element(choices("Font")).toHaveTextContent("Inter");
  await choices("Font").click();
  const option = page.getByRole("option", { name: "Bagel Fat One", exact: true });
  await expect.element(option).toBeVisible();
  // The list alone reads none.
  expect(isRead("Bagel Fat One")).toBe(false);
  await option.click();
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(isRead("Bagel Fat One")).toBe(true);
  const ruler = document.createElement("span");
  ruler.style.cssText = 'position:fixed;white-space:pre;font:400 16px "Bagel Fat One"';
  ruler.style.textRendering = "geometricPrecision";
  ruler.textContent = "Low tide";
  document.body.append(ruler);
  const width = Math.ceil(ruler.getBoundingClientRect().width);
  ruler.remove();
  expect(lastProps()).toMatchObject({ fontFamily: "Bagel Fat One", fontWeight: 400, width });
});

it("keeps the font of a text when the new one cannot be read", async () => {
  await using _ = await openText(words("Low tide"));
  const load = vi.spyOn(document.fonts, "load").mockRejectedValue(new Error("offline"));
  try {
    await choices("Font").click();
    await page.getByRole("option", { name: "Caveat", exact: true }).click();
    await expect.poll(() => load.mock.calls.length).toBe(1);
    await expect.element(choices("Font")).toHaveTextContent("Inter");
    expect(sent).not.toHaveBeenCalled();
  } finally {
    load.mockRestore();
  }
});

it("says which fonts are missing", async () => {
  await using _ = await openText({ ...words("Low tide"), fontFamily: "Helvetica" });
  await expect.element(choices("Font")).toHaveTextContent("Helvetica");
  await expect
    .element(page.getByText("Missing fonts: Helvetica. Their text is shown in Inter."))
    .toBeVisible();
});

it("says that a font could not be read when that is known later", async () => {
  await using _ = await openText({ ...words("Hello"), fontFamily: "Fraunces" });
  await expect.element(choices("Font")).toHaveTextContent("Fraunces");
  const broken = new FontFace("Fraunces Variable", "url(/no-such-font.woff2)");
  document.fonts.add(broken);
  await broken.load().catch(() => {});
  await expect.element(page.getByText(/^Fonts that could not be loaded: Fraunces\./)).toBeVisible();
  document.fonts.delete(broken);
});

it("offers only the weights a font has", async () => {
  await using _ = await openText({ ...words("Low tide"), fontFamily: "Space Grotesk" });
  await choices("Weight of the letters").click();
  const names = () =>
    page
      .getByRole("option")
      .elements()
      .map((option) => option.textContent);
  await expect.poll(names).toEqual(["Light", "Regular", "Medium", "Semibold", "Bold"]);
});

it("makes a list of a text with the height it then needs, and takes it back", async () => {
  // Both words fit on one line, but not beside a marker.
  const narrow = { ...words("Low tide"), width: 66, grow: "height" };
  {
    await using _ = await openText(narrow);
    await page.getByRole("button", { name: "Bulleted list" }).click();
    expect(lastProps()).toMatchObject({ list: "bullet", height: 39 });
  }
  await using _ = await openText({ ...narrow, list: "bullet" });
  await page.getByRole("button", { name: "Bulleted list" }).click();
  expect(lastProps()).toMatchObject({ list: null, height: 20 });
});

it("types a list where it is drawn, with a marker for each line as it comes", async () => {
  await using _ = await openText({ ...words("Boots\nWater"), list: "number", grow: "height" });
  const drawnAt = note().element().querySelector("[data-design-item]")!.getBoundingClientRect();
  await note().dblClick({ force: true });
  const field = page.getByRole("textbox", { name: "Text", exact: true });
  await expect.element(field).toBeVisible();
  const box = field.element() as HTMLTextAreaElement;
  const zoom = box.getBoundingClientRect().width / box.offsetWidth;
  const indent = Number.parseFloat(getComputedStyle(box).paddingInlineStart);
  expect(box.getBoundingClientRect().left + indent * zoom).toBeCloseTo(drawnAt.left, 1);
  expect(box.getBoundingClientRect().top).toBeCloseTo(drawnAt.top, 1);
  const markers = () =>
    [...box.parentElement!.querySelectorAll<HTMLElement>("[data-design-item]")].map((line) => [
      line.style.listStyleType,
      getComputedStyle(line).visibility,
      getComputedStyle(line.querySelector("span")!).visibility,
    ]);
  await field.fill("Boots\nWater\n");
  await expect
    .poll(markers)
    .toEqual(["1.", "2.", "3."].map((marker) => [`"${marker}\u00a0"`, "visible", "hidden"]));
});

it("keeps what is typed where it is drawn, in a font that goes past its line too", async () => {
  const props = { ...words("Boots"), fontFamily: "Literata", fontSize: 60, grow: "height" };
  await using _ = await openText(props);
  await expect.poll(() => isRead("Literata Variable")).toBe(true);
  await note().dblClick({ force: true });
  const field = page.getByRole("textbox", { name: "Text", exact: true });
  await field.click();
  await userEvent.keyboard("{Control>}{End}{/Control}{Enter}Water");
  const box = field.element() as HTMLTextAreaElement;
  expect(box.value).toBe("Boots\nWater");
  // It has where to scroll to, and stays.
  expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);
  await expect.poll(() => box.scrollTop).toBe(0);
});
