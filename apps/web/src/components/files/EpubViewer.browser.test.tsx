import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import "~/index.css";
import EpubViewer from "./EpubViewer";
import { FileLinksContext } from "./fileLinksContext";
import type { EpubPage } from "./officePreviewProtocol";

const text = (html: string) => `<p style="margin:60px 40px;font:20px/30px sans-serif">${html}</p>`;
const html = `${text("Before")}${text('Read <a href="#" data-epub-external="https://example.com/book">the notes</a> first')}`;

it.each<[string, EpubPage]>([
  ["flowing", { html }],
  ["fixed", { html, fixed: { width: 600, height: 400 } }],
])("right-clicks a link in a %s page read at 150%%", async (_, page) => {
  const showMenu = vi.fn();
  await using screen = await render(
    <FileLinksContext value={{ open: vi.fn(), showMenu }}>
      <div style={{ display: "flex", width: 900, height: 600 }}>
        <EpubViewer
          name="book.epub"
          book={{
            type: "epub",
            first: 0,
            rtl: false,
            chapters: [{ title: "One", linear: true }],
            contents: [],
          }}
          response={{ type: "epub-page", index: 0, result: page }}
          sizeBytes={undefined}
          loadPage={() => {}}
        />
      </div>
    </FileLinksContext>,
  );
  const frame = screen.getByTitle("book.epub: One").element() as HTMLIFrameElement;
  await vi.waitFor(() => expect(frame.contentDocument?.querySelector("a")).toBeTruthy());
  const increase = screen.getByRole("button", { name: "Increase reading size" });
  await userEvent.click(increase);
  await userEvent.click(increase);
  await expect.element(screen.getByText("150%")).toBeVisible();

  const doc = frame.contentDocument!;
  const link = doc.querySelector("a")!;
  const box = link.getBoundingClientRect();
  const scale = frame.getBoundingClientRect().width / frame.offsetWidth;
  const position = {
    x: Math.round((box.left + box.width / 2) * scale),
    y: Math.round((box.top + box.height / 2) * scale),
  };
  const events: { target: EventTarget | null; prevented: boolean }[] = [];
  doc.defaultView!.addEventListener("contextmenu", (event) =>
    events.push({ target: event.target, prevented: event.defaultPrevented }),
  );

  await userEvent.click(frame, { button: "right", position });
  expect(events.map(({ target }) => target)).toEqual([link]);
  expect(showMenu).toHaveBeenCalledExactlyOnceWith(expect.anything(), "https://example.com/book");
  // The menu opens under the pointer, to the page's own pixel: the click is rounded to it.
  const at = frame.getBoundingClientRect();
  const [event] = showMenu.mock.lastCall!;
  expect(Math.abs(event.clientX - at.left - position.x)).toBeLessThanOrEqual(scale);
  expect(Math.abs(event.clientY - at.top - position.y)).toBeLessThanOrEqual(scale);

  showMenu.mockClear();
  doc.getSelection()!.selectAllChildren(link.parentElement!);
  await userEvent.click(frame, { button: "right", position });
  expect(doc.getSelection()!.toString()).toContain("the notes");
  expect(events[1]).toEqual({ target: link, prevented: false });
  expect(showMenu).not.toHaveBeenCalled();
});
