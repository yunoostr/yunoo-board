/** The places the engine works out, against those a browser gives to the same settings in CSS. */
import type { DesignProps } from "@yunoo/contracts";
import { autoLayoutOf, designLayoutCss, designSizeCss } from "@yunoo/shared/designLayout";
import { describe, expect, it } from "vite-plus/test";

import { type Drawn, fileOf, treeOf } from "../../../../test/designFile";
import { measuredText, runsOf, runStyle, textStyle } from "../designText";
import type { DesignNode } from "../designTree";

/** The element and what it holds, as a page of the web would have it. */
function onTheWeb(node: DesignNode, holder: DesignNode | null): HTMLElement {
  const { element, box, children } = node;
  const own = autoLayoutOf(element);
  const made = document.createElement("div");
  made.dataset.id = element.id;
  const { width, height } = element.props;
  const room = { width: Number(width ?? box.width), height: Number(height ?? box.height) };
  const around = holder === null ? null : autoLayoutOf(holder.element);
  const css: Record<string, string> = {
    ...(own !== null && designLayoutCss(own)),
    ...designSizeCss(element, around, room),
  };
  if (element.props.hidden === true) css.display = "none";
  if (element.type === "text") {
    made.dataset.words = "";
    Object.assign(made.style, textStyle(element.props));
    // The drawing gives a text whole units.
    if (css.width === "max-content") css.width = `${measuredText(element.props, null).width}px`;
  }
  for (const [name, value] of Object.entries(css)) made.style.setProperty(name, value);
  for (const run of runsOf(element.props)) {
    const part = document.createElement("span");
    Object.assign(part.style, runStyle(run));
    part.textContent = run.text;
    made.append(part);
  }
  made.append(...children.map((child) => onTheWeb(child, node)));
  return made;
}

/** A browser counts in 64ths of a unit, each of which may be lost at every element before. */
const SLACK = 0.2;

/** Each box of the frame `f`, in the page, by the engine and by the browser. */
function bothWays(drawn: ReadonlyArray<Drawn>) {
  const tree = treeOf(fileOf(...drawn));
  const root = tree.nodes.get("f")!;
  const page = onTheWeb(root, null);
  Object.assign(page.style, { position: "absolute", left: "0", top: "0" });
  document.body.append(page);
  // One as wide as its frame, which may be as wide as it is: the browser keeps its part of a unit.
  const loose = [...page.querySelectorAll<HTMLElement>("[data-words]")];
  const slack = SLACK + loose.filter(({ style }) => style.width === "").length;
  const engine: Record<string, ReadonlyArray<number>> = {};
  const browser: typeof engine = {};
  const visit = (node: DesignNode, x: number, y: number) => {
    if (node.element.props.hidden === true) return;
    const { id } = node.element;
    engine[id] = [x, y, node.box.width, node.box.height];
    const seen = page.dataset.id === id ? page : page.querySelector(`[data-id="${id}"]`)!;
    const rect = seen.getBoundingClientRect();
    browser[id] = [rect.x, rect.y, rect.width, rect.height];
    for (const child of node.children) visit(child, x + child.box.x, y + child.box.y);
  };
  visit(root, 0, 0);
  page.remove();
  return { engine, browser, slack };
}
const expectSame = (drawn: ReadonlyArray<Drawn>) => {
  const { engine, browser, slack } = bothWays(drawn);
  for (const [id, places] of Object.entries(engine)) {
    places.forEach((value, index) => {
      const off = Math.abs(value - browser[id]![index]!);
      if (off > slack) {
        throw new Error(
          `${id}: ${places.join()} here, ${browser[id]!.join()} there\n${JSON.stringify(drawn)}`,
        );
      }
    });
  }
};

const text = (words: string, more: DesignProps = {}): DesignProps => ({
  runs: { base: { order: "a0", text: words } },
  // Lines of whole units.
  lineHeight: 1.25,
  ...more,
});
const FILL = { sizing: { horizontal: "fill" } };

describe("a frame that lays out what it holds", () => {
  it("puts a card where the web does", () => {
    const layout = { mode: "row", gap: 14, padding: { top: 10, left: 12, right: 12, bottom: 10 } };
    expectSame([
      ["f", "page", "frame", { width: 300, height: 400, layout: { mode: "column", gap: 9 } }],
      ["title", "f", "text", text("On foot, now", { grow: "width", fontSize: 32 })],
      ["card", "f", "frame", { layout: { ...layout, align: "center" }, ...FILL }],
      ["picture", "card", "rectangle", { width: 80, height: 80 }],
      ["words", "card", "frame", { layout: { mode: "column", gap: 4 }, ...FILL }],
      ["name", "words", "text", text("The lighthouse", { grow: "width", fontWeight: 700 })],
      [
        "note",
        "words",
        "text",
        text("One hour and twenty minutes, back before ten past four", {
          grow: "height",
          width: 10,
          ...FILL,
        }),
      ],
      ["next", "f", "rectangle", { width: 50, height: 50, sizing: { vertical: "fill" } }],
    ]);
  });

  it("agrees with the browser on frames of any kind", () => {
    let seed = 618;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const below = (most: number) => Math.floor(random() * most);
    const one = <Value>(...values: ReadonlyArray<Value>) => values[below(values.length)]!;
    const layoutOf = (mode: "row" | "column"): DesignProps => ({
      mode,
      wrap: random() < 0.4,
      gap: below(20),
      crossGap: below(20),
      padding: { top: below(20), right: below(20), bottom: below(20), left: below(20) },
      align: one("start", "center", "end", "stretch"),
      justify: one("start", "center", "end", "space-between"),
    });
    for (let round = 0; round < 400; round++) {
      const drawn: Array<Drawn> = [];
      let count = 0;
      /** `free` are the sides on which the frame has a size to share. */
      const fill = (
        parent: string,
        mode: "row" | "column",
        free: { readonly horizontal: boolean; readonly vertical: boolean },
        depth: number,
      ) => {
        for (let each = 0; each < 1 + below(5); each++) {
          const id = `e${count++}`;
          const horizontal = free.horizontal && random() < 0.4 ? "fill" : one("fixed", "hug");
          const vertical = free.vertical && random() < 0.3 ? "fill" : one("fixed", "hug");
          const size = { width: 5 + below(120), height: 5 + below(90) };
          const sizing = { horizontal, vertical };
          const hidden = random() < 0.1 ? { hidden: true } : {};
          const kind = depth < 3 ? one("frame", "rectangle", "text") : one("rectangle", "text");
          if (kind === "text") {
            const grow = one("width", "height", "none");
            const words = "one of several words ".repeat(1 + below(4)).trim();
            drawn.push([id, parent, "text", text(words, { ...size, grow, sizing, ...hidden })]);
          } else if (kind === "rectangle") {
            drawn.push([id, parent, "rectangle", { ...size, sizing, ...hidden }]);
          } else {
            const inner = one("row", "column");
            const layout = layoutOf(inner);
            drawn.push([id, parent, "frame", { ...size, sizing, layout, ...hidden }]);
            fill(
              id,
              inner,
              { horizontal: horizontal !== "hug", vertical: vertical === "fixed" },
              depth + 1,
            );
          }
        }
      };
      const mode = one("row", "column");
      drawn.push([
        "f",
        "page",
        "frame",
        { width: 150 + below(400), height: 100 + below(400), layout: layoutOf(mode) },
      ]);
      fill("f", mode, { horizontal: true, vertical: true }, 1);
      expectSame(drawn);
    }
    expect(seed).not.toBe(618);
  });
});
