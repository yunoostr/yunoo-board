import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  componentsThatStay,
  copyPatch,
  DESIGN_WHOLE,
  designShown,
  detachedCopy,
  expandDesignCopies,
  showComponent,
  shownSizes,
} from "./designCopies.ts";
import { mergeDesignProps } from "./designElement.ts";
import { textOf } from "./designRuns.ts";

const element = (
  id: string,
  type: string,
  parentId: string | null,
  props: DesignProps = {},
): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: "a0",
  type,
  version: 1,
  props,
});
type Elements = ReadonlyMap<string, DesignElement>;
const file = (...elements: ReadonlyArray<DesignElement>): Elements =>
  new Map(elements.map((each) => [each.id, each]));
const written = (text: string, more: DesignProps = {}) => ({
  runs: { base: { order: "a0", text } },
  ...more,
});
const painted = (color: string) => ({ fills: { base: { order: "a0", kind: "solid", color } } });
const colorOf = ({ props }: DesignElement) =>
  (props.fills as { base: { color: string } }).base.color;

const page = element("page", "page", null);
const card = element("card", "frame", "page", {
  name: "Card",
  role: "component",
  x: 10,
  y: 20,
  width: 300,
  height: 80,
  ...painted("#ffffff"),
});
const title = element("title", "text", "card", written("Vase", { x: 8, y: 8, name: "Title" }));
const dot = element("dot", "ellipse", "card", {
  x: 270,
  width: 12,
  height: 12,
  ...painted("#c2572f"),
});
const copy = (id: string, component: string, parentId: string, props: DesignProps = {}) =>
  element(id, "instance", parentId, { component, x: 400, y: 0, ...props });
/** A change made on what is seen of a copy, as it is saved. */
const changed = (all: Elements, id: string, path: string, patch: DesignProps): Elements => {
  const seen = expandDesignCopies(all).get(path === DESIGN_WHOLE ? id : `${id}/${path}`)!;
  const before = all.get(id)!;
  const said = copyPatch(before, path, seen, patch)!;
  return new Map([...all, [id, { ...before, props: mergeDesignProps(before.props, said) }]]);
};
const put = (all: Elements, next: DesignElement): Elements => new Map([...all, [next.id, next]]);

describe("expandDesignCopies", () => {
  it("draws a copy from its component, at its own place, with parts of its own names", () => {
    const seen = expandDesignCopies(file(page, card, title, dot, copy("one", "card", "page")));
    expect(seen.get("one")).toMatchObject({
      type: "frame",
      parentId: "page",
      props: { component: "card", name: "Card", x: 400, y: 0, width: 300, height: 80 },
    });
    expect(seen.get("one")!.props).not.toHaveProperty("role");
    expect(seen.get("one/title")).toMatchObject({ parentId: "one", props: title.props });
    expect(seen.size).toBe(7);
  });

  it("follows each change of the component, and keeps what the copy says itself", () => {
    let all = file(
      page,
      card,
      title,
      dot,
      copy("one", "card", "page"),
      copy("two", "card", "page"),
    );
    all = changed(all, "one", "title", { runs: { base: { text: "Bowl" } } });
    all = changed(all, "one", "dot", { fills: { base: { color: "#336699" } } });
    all = put(all, { ...title, props: written("Plate", { x: 40, y: 8, fontSize: 30 }) });
    all = put(all, { ...dot, props: { ...dot.props, x: 5, ...painted("#000000") } });
    const seen = expandDesignCopies(all);
    expect(seen.get("one/title")!.props).toMatchObject({ x: 40, fontSize: 30 });
    expect(textOf(seen.get("one/title")!.props)).toBe("Bowl");
    expect(textOf(seen.get("two/title")!.props)).toBe("Plate");
    expect([colorOf(seen.get("one/dot")!), colorOf(seen.get("two/dot")!)]).toEqual([
      "#336699",
      "#000000",
    ]);
    expect(seen.get("one/dot")!.props.x).toBe(5);
  });

  it("keeps a text of its own when the component is drawn again without it, for when it is back", () => {
    const all = changed(file(page, card, title, copy("one", "card", "page")), "one", "title", {
      runs: { base: { text: "Bowl" } },
    });
    const without = new Map([...all].filter(([id]) => id !== "title"));
    expect(expandDesignCopies(without).has("one/title")).toBe(false);
    expect(textOf(expandDesignCopies(put(without, title)).get("one/title")!.props)).toBe("Bowl");
  });

  it("shows the copies that a component holds, each with what is said of it at every level", () => {
    const list = element("list", "frame", "page", { role: "component", width: 300, height: 200 });
    let all = file(page, card, title, dot, list, copy("row", "card", "list"));
    all = changed(all, "row", "title", { runs: { base: { text: "Bowl" } } });
    all = put(all, copy("board", "list", "page"));
    all = put(all, copy("other", "list", "page"));
    expect(expandDesignCopies(all).get("board/row/title")!.parentId).toBe("board/row");
    expect(textOf(expandDesignCopies(all).get("board/row/title")!.props)).toBe("Bowl");
    all = changed(all, "board", "row/title", { runs: { base: { text: "Jug" } } });
    expect(
      ["board", "other"].map((id) => textOf(expandDesignCopies(all).get(`${id}/row/title`)!.props)),
    ).toEqual(["Jug", "Bowl"]);
  });

  it("keeps the objects of what did not change, and a file without a copy as it is", () => {
    const all = file(page, card, title, dot, copy("one", "card", "page"));
    const seen = expandDesignCopies(all);
    const moved = expandDesignCopies(put(all, element("note", "ellipse", "page")));
    expect(moved.get("one/title")).toBe(seen.get("one/title"));
    const plain = file(page, card, title);
    expect(expandDesignCopies(plain)).toBe(plain);
  });

  it("draws nothing without end for a file whose component holds itself", () => {
    const seen = expandDesignCopies(file(page, card, copy("one", "card", "card")));
    expect(seen.size).toBeLessThan(6);
  });
});

describe("copyPatch", () => {
  const all = file(page, card, title, dot, copy("one", "card", "page"));
  const seen = expandDesignCopies(all);
  const one = all.get("one")!;

  it("leaves to the component where a part is, how it is written and what it is called", () => {
    for (const patch of [{ rotation: 5 }, { name: "Other" }, { fontSize: 12 }, { hidden: true }]) {
      expect(copyPatch(one, "title", seen.get("one/title")!, patch)).toBeNull();
    }
    // Typing says how large the text gets too: its component decides that.
    const typed = { width: 90, runs: { base: { text: "Bowl" } } };
    expect(copyPatch(one, "title", seen.get("one/title")!, typed)).toEqual({
      overrides: { title: { text: "Bowl" } },
    });
  });

  it("keeps a color that is taken away from coming back with the component's", () => {
    const next = changed(all, "one", "dot", { fills: null });
    expect(expandDesignCopies(next).get("one/dot")!.props.fills).toEqual({});
    const repainted = put(next, { ...dot, props: { ...dot.props, ...painted("#123456") } });
    expect(expandDesignCopies(repainted).get("one/dot")!.props.fills).toEqual({});
  });

  it("gives a colored part of a text the one color that a copy says", () => {
    const runs = {
      a: { order: "a0", text: "Two ", color: "#ff0000" },
      b: { order: "a1", text: "bowls" },
    };
    const drawn = put(all, { ...title, props: { ...title.props, runs, ...painted("#000000") } });
    const next = changed(drawn, "one", "title", { fills: { base: { color: "#00ff00" } } });
    const { props } = expandDesignCopies(next).get("one/title")!;
    expect(JSON.stringify(props.runs)).not.toContain("#ff0000");
    expect(textOf(props)).toBe("Two bowls");
  });

  it("says what a frame is without a setting, where its component has one", () => {
    const faint = put(all, { ...card, props: { ...card.props, opacity: 0.4 } });
    const next = changed(faint, "one", DESIGN_WHOLE, { opacity: null });
    expect(expandDesignCopies(next).get("one")!.props.opacity).toBe(1);
  });
});

describe("detachedCopy", () => {
  it("makes real elements that look the same, and leaves a copy in it one", () => {
    const list = element("list", "frame", "page", { role: "component", ...painted("#eeeeee") });
    const note = element("note", "text", "list", written("Shelf"));
    let all = file(page, card, title, dot, list, note, copy("row", "card", "list"));
    all = put(all, copy("board", "list", "page"));
    all = changed(all, "board", "note", { runs: { base: { text: "Window" } } });
    all = changed(all, "board", "row/title", { runs: { base: { text: "Jug" } } });
    all = changed(all, "board", "row", painted("#101010"));
    const made = detachedCopy(all, all.get("board")!, (path) =>
      DesignElementId.make(path === DESIGN_WHOLE ? "free" : `free-${path}`),
    );
    const after = new Map([...all].filter(([id]) => id !== "board"));
    for (const each of made) after.set(each.id, { ...each, version: 1 });
    const [before, now] = [expandDesignCopies(all), expandDesignCopies(after)];
    expect(now.get("free")!.props).not.toHaveProperty("component");
    expect(now.get("free-row")!.props.component).toBe("card");
    const drawn = (elements: Elements, id: string) => {
      const { component: _component, ...props } = elements.get(id)!.props;
      return props;
    };
    for (const [was, is] of [
      ["board", "free"],
      ["board/note", "free-note"],
      ["board/row", "free-row"],
      ["board/row/title", "free-row/title"],
      ["board/row/dot", "free-row/dot"],
    ] as const) {
      expect(drawn(now, is)).toEqual(drawn(before, was));
    }
  });
});

describe("components that are deleted", () => {
  const shown = (...elements: ReadonlyArray<DesignElement>) => elements.map(designShown);

  it("stay with all they hold as long as a copy that stays shows them, even through others", () => {
    const list = element("list", "frame", "page", { role: "component" });
    const all = shown(
      page,
      card,
      title,
      list,
      copy("row", "card", "list"),
      copy("one", "list", "other"),
    );
    const removed = new Set(["page", "card", "title", "list", "row"]);
    const { tops, staying } = componentsThatStay(all, removed);
    expect(new Set(tops)).toEqual(new Set(["card", "list"]));
    expect(staying).toEqual(new Set(["card", "title", "list", "row"]));
  });

  it("go when their copies go too", () => {
    const all = shown(page, card, title, copy("one", "card", "page"));
    expect(componentsThatStay(all, new Set(["card", "title", "one"])).tops).toEqual([]);
  });

  it("stay once, in the one that holds them", () => {
    const inner = element("inner", "frame", "card", { role: "component" });
    const all = shown(page, card, inner, copy("a", "inner", "other"), copy("b", "card", "other"));
    expect(componentsThatStay(all, new Set(["card", "inner"])).tops).toEqual(["card"]);
  });
});

describe("shownSizes", () => {
  it("counts what each component shows, and refuses one that shows itself by any way", () => {
    const list = element("list", "frame", "page", { role: "component" });
    const fine = [card, title, dot, list, copy("a", "card", "list"), copy("b", "card", "list")];
    expect(shownSizes(fine.map(designShown))).toEqual(
      new Map([
        ["card", 2],
        ["list", 6],
      ]),
    );
    expect(shownSizes([card, copy("a", "card", "card")].map(designShown))).toBeNull();
    const around = [card, list, copy("a", "card", "list"), copy("b", "list", "card")];
    expect(shownSizes(around.map(designShown))).toBeNull();
  });
});

describe("the states of a component", () => {
  const states = element("states", "frame", "page", { role: "variants", name: "Button" });
  const state = (id: string, name: string) =>
    element(id, "frame", "states", { name, role: "component", width: 80, height: 30 });
  const words = (id: string, parentId: string, text: string, more: DesignProps = {}) =>
    element(id, "text", parentId, written(text, { name: "Label", ...more }));
  const all = file(
    page,
    states,
    state("normal", "Normal"),
    words("a", "normal", "Send"),
    state("off", "Off"),
    words("b", "off", "Sent", { part: "a" }),
    state("other", "Other"),
    words("c", "other", "Wait"),
    copy("mine", "normal", "page", { overrides: { a: { text: "Buy" } } }),
  );
  const shows = (component: string, from = all) => {
    const before = from.get("mine")!;
    const props = mergeDesignProps(before.props, showComponent(from, before, component));
    return put(from, { ...before, props });
  };
  const said = (elements: Elements) =>
    [...expandDesignCopies(elements).values()].flatMap(({ id, type, props }) =>
      type === "text" && id.startsWith("mine/") ? [textOf(props)] : [],
    );

  it("keep what a copy says when it takes another one, and back", () => {
    const off = shows("off");
    expect(off.get("mine")!.props.overrides).toEqual({ a: { text: "Buy" } });
    expect(said(off)).toEqual(["Buy"]);
    // Drawn apart, its text is the one of the same name.
    const other = shows("other", off);
    expect(said(other)).toEqual(["Buy"]);
    expect(said(shows("normal", other))).toEqual(["Buy"]);
  });

  it("give their copies the name of the component", () => {
    expect(expandDesignCopies(all).get("mine")!.props.name).toBe("Button");
  });

  it("have each part once, even when one is moved beside its twin", () => {
    const moved = put(all, { ...all.get("b")!, parentId: DesignElementId.make("normal") });
    expect(said(moved).toSorted()).toEqual(["Buy", "Sent"]);
  });

  it("stay together with their frame while a copy shows one of them", () => {
    const { tops, staying } = componentsThatStay(
      [...all.values()].map(designShown),
      new Set(["states", "normal", "a", "off", "b", "other", "c"]),
    );
    expect(tops).toEqual(["states"]);
    expect(staying.size).toBe(7);
  });
});

it("leaves the link of a component out of its copies, which have those of its parts and their own", () => {
  const link = (to: string) => ({ link: { to } });
  const seen = expandDesignCopies(
    file(
      page,
      { ...card, props: { ...card.props, ...link("one") } },
      { ...title, props: { ...title.props, ...link("two") } },
      copy("plain", "card", "page"),
      copy("linked", "card", "page", link("three")),
    ),
  );
  expect(seen.get("plain")!.props.link).toBeUndefined();
  expect(seen.get("linked")!.props.link).toEqual({ to: "three" });
  expect(seen.get("plain/title")!.props.link).toEqual({ to: "two" });
});
