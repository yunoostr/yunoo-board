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
import { ToastProvider } from "../../ui/toast";
import { showDesignPage } from "../designCameras";
import { DesignEditor } from "../DesignEditor";
import { importedFont } from "../fonts/designFonts";
import { isFont, keepImportedFont, readImportedFont } from "../fonts/importedFonts";
import { type DesignFontFiles, DesignFontFilesContext } from "../fonts/useDesignFontFiles";
import tideFile from "@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2?url";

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

const HERE = EnvironmentId.make("here");
const fileOfText = (props: Props) =>
  new Map(
    [
      element("page", "page", null, { name: "Page" }),
      element("note", "text", "page", { x: 0, y: 0, width: 200, height: 60, ...props }),
      { ...element("other", "page", null, { name: "Other" }), order: "a1" },
    ].map((each) => [each.id as string, each]),
  );
const editor = (
  elements: ReadonlyMap<string, DesignElement>,
  fonts: DesignFontFiles | null,
  readOnly = false,
) => (
  <ToastProvider>
    <div style={{ display: "flex", width: 1150, height: 600 }}>
      <DesignFontFilesContext value={fonts}>
        <DesignEditor
          environmentId={HERE}
          fileKey={`text-${files}`}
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
          readOnly={readOnly}
          maximized
          onToggleMaximized={() => {}}
        />
      </DesignFontFilesContext>
    </div>
  </ToastProvider>
);

/** A file with one text, which is selected. */
async function openText(props: Props, fonts: DesignFontFiles | null = null) {
  sent.mockClear();
  files += 1;
  await page.viewport(1280, 720);
  const screen = await render(editor(fileOfText(props), fonts));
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
  const above = Number.parseFloat(getComputedStyle(box).paddingTop);
  expect(box.getBoundingClientRect().top + above * zoom).toBeCloseTo(drawnAt.top, 1);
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
  await expect.poll(() => box.scrollTop).toBe(0);
  // What goes under the last line is not cut.
  const drawn = box.parentElement!.getBoundingClientRect();
  expect(box.getBoundingClientRect().bottom).toBeGreaterThan(drawn.bottom + 5);
});

const fileOf = (letter: string) => ({ asset: letter.repeat(64), lightest: 400, heaviest: 400 });
const tideBytes = async () => (await fetch(tideFile)).arrayBuffer();
const woff2 = "font/woff2";
const importInto = async (add: NonNullable<DesignFontFiles["add"]>) => {
  const screen = await openText(
    { ...words("Low tide"), grow: "width" },
    { imported: [], read: async () => true, add },
  );
  await choices("Font").click();
  await page.getByRole("option", { name: "Import a font…", exact: true }).click();
  await expect
    .element(page.getByText(/^Import only a font you have the right to use/))
    .toBeVisible();
  return screen;
};
const chooseFile = (name: string) =>
  userEvent.upload(
    page.elementLocator(document.querySelector('[role="dialog"] input[type="file"]')!),
    new File(["any"], name),
  );

it("writes a text with a font that was just imported, in the size it takes", async () => {
  const font = importedFont("Tide", fileOf("a"));
  const add = vi.fn(async () => {
    await keepImportedFont(font, { bytes: await tideBytes(), mimeType: woff2 });
    return font;
  });
  await using _ = await importInto(add);
  const { width: before } = note().element().getBoundingClientRect();
  const asked = vi.fn((event: Event) => event.preventDefault());
  document.querySelector('[role="dialog"] input[type="file"]')!.addEventListener("click", asked);
  await page.getByRole("button", { name: "Choose a file" }).click();
  expect(asked).toHaveBeenCalledOnce();
  await chooseFile("tide.woff2");
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  const props = lastProps();
  expect(props).toMatchObject({ fontFamily: "Tide", fontFile: fileOf("a") });
  expect(props.width).not.toBeCloseTo(before, 0);
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

const importLate = async () => {
  const font = importedFont("Tide", fileOf("a"));
  await keepImportedFont(font, { bytes: await tideBytes(), mimeType: woff2 });
  const sending = Promise.withResolvers<Awaited<ReturnType<NonNullable<DesignFontFiles["add"]>>>>();
  const fonts = { imported: [], read: async () => true, add: () => sending.promise };
  const screen = await importInto(fonts.add);
  await chooseFile("tide.woff2");
  await expect.element(page.getByRole("button", { name: "Importing…" })).toBeVisible();
  const show = (elements: ReadonlyMap<string, DesignElement>, readOnly = false) =>
    screen.rerender(editor(elements, fonts, readOnly));
  return { screen, font, fonts, sending, show };
};
const lowTide = { ...words("Low tide"), grow: "width" };

it("writes the text it was for once another page is open, and leaves the hands where they are", async () => {
  const { screen, font, sending } = await importLate();
  await using _ = screen;
  showDesignPage(`text-${files}`, "other");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  sending.resolve(font);
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(lastProps()).toMatchObject({ fontFamily: "Tide", fontFile: fileOf("a") });
  await expect.element(page.getByRole("application")).toBeVisible();
  expect(document.activeElement).toBe(field);
  expect(document.querySelector('[data-design-element="note"]')).toBeNull();
  field.remove();
});

it.each([
  [
    "the text was deleted",
    new Map([...fileOfText(lowTide)].filter(([id]) => id !== "note")),
    false,
  ],
  ["someone locked the text", fileOfText({ ...lowTide, locked: true }), false],
  ["the design can only be looked at", fileOfText(lowTide), true],
] as const)("says that a font was not added when %s meanwhile", async (_, elements, readOnly) => {
  const { screen, font, sending, show } = await importLate();
  await using _screen = screen;
  await show(elements, readOnly);
  sending.resolve(font);
  await expect.element(page.getByText("“tide.woff2” was not added")).toBeVisible();
  expect(sent).not.toHaveBeenCalled();
});

it("says why a font was refused once its text is gone", async () => {
  const { screen, sending, show } = await importLate();
  await using _ = screen;
  await show(new Map([...fileOfText(lowTide)].filter(([id]) => id !== "note")));
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  sending.resolve("too-large");
  await expect
    .element(page.getByText("This font is too large: it can be up to 10 MB."))
    .toBeVisible();
});

it("takes nothing once the dialog was closed by hand", async () => {
  const { screen, font, sending } = await importLate();
  await using _ = screen;
  await page.getByRole("button", { name: "Cancel" }).click();
  sending.resolve(font);
  await sending.promise;
  await expect.element(choices("Font")).toHaveTextContent("Inter");
  expect(sent).not.toHaveBeenCalled();
});

it("says why a file was not imported, and leaves the text alone", async () => {
  await using _ = await importInto(async (file) =>
    file.name === "big.ttf" ? "too-large" : "unknown-type",
  );
  await chooseFile("big.ttf");
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("This font is too large: it can be up to 10 MB.");
  await chooseFile("notes.ttf");
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent(
      "This file is not a font that can be read. Choose a TTF, OTF, WOFF or WOFF2 file.",
    );
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(sent).not.toHaveBeenCalled();
  await expect.element(choices("Font")).toHaveTextContent("Inter");
});

it("shows the weight that the letters of a font have", async () => {
  const fontFile = { asset: "d".repeat(64), lightest: 700, heaviest: 700 };
  await using _ = await openText({ ...words("Hi"), fontFamily: "Heavy", fontFile });
  await expect.element(choices("Weight of the letters")).toHaveTextContent("Bold");
});

it("says that an imported font is gone, or did not come in yet", async () => {
  const font = importedFont("Shore", fileOf("b"));
  await using _ = await openText({ ...words("Hi"), fontFamily: "Shore", fontFile: fileOf("b") });
  await expect.element(choices("Font")).toHaveTextContent("Shore");
  await readImportedFont(font, () => Promise.reject(new Error("offline")));
  await expect.element(page.getByText(/^Fonts that could not be loaded: Shore\./)).toBeVisible();
  // Asked again, the server answers that it has none.
  await readImportedFont(font, async () => null);
  await expect.element(page.getByText(/^Missing fonts: Shore\./)).toBeVisible();
});

it("tells a font from any other file by drawing with it", async () => {
  expect(await isFont(await tideBytes())).toBe(true);
  expect(await isFont(new TextEncoder().encode("wOF2 and no font").buffer)).toBe(false);
});
