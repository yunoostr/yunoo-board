import { DESIGN_ELEMENT_PROPS, type DesignElement, DesignElementId } from "@yunoo/contracts";
import { designPathBounds, readDesignPath } from "@yunoo/shared/designPath";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { designTree } from "../designTree";
import { isSvg, MOST_SHAPES, placeSvg, readSvg } from "./pastedSvg";

const isKnown = {
  group: Schema.is(DESIGN_ELEMENT_PROPS.group),
  path: Schema.is(DESIGN_ELEMENT_PROPS.path),
};
const svg = (inside: string, attributes = 'viewBox="0 0 100 100"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${inside}</svg>`;
const read = (text: string) => Result.getOrThrow(readSvg(text));
const problem = (text: string) => Result.getOrThrow(Result.flip(readSvg(text)));
/** What each shape covers, to a tenth: `[x, y, width, height]`. */
const covers = (text: string) =>
  read(text).shapes.map(({ path }) => {
    const { x, y, width, height } = designPathBounds(path)!;
    return [x, y, width, height].map((side) => Math.round(side * 10) / 10);
  });
const looks = (text: string) => read(text).shapes.map(({ props }) => props);
const page: DesignElement = {
  id: DesignElementId.make("page"),
  parentId: null,
  order: "a0",
  type: "page",
  version: 1,
  props: {},
};
const place = (text: string) =>
  placeSvg(
    designTree(new Map([["page", page]]), "page", 0),
    read(text),
    "Pasted icons",
    { x: 500, y: 300 },
    { width: 600, height: 400 },
  );

describe("an SVG for a design", () => {
  it("is told from any other text", () => {
    for (const text of [svg(""), "  <svg>", '<?xml version="1.0"?>\n<svg/>', "<!-- a --><svg >"]) {
      expect(isSvg(text)).toBe(true);
    }
    for (const text of ["", "svg", "an <svg> tag", "<p>1</p>", "<svgs>"]) {
      expect(isSvg(text)).toBe(false);
    }
  });

  it("gives every kind of shape its place", () => {
    const shapes = `
      <path d="m10 10h20v30z"/>
      <rect x="1" y="2" width="30" height="40"/>
      <rect x="1" y="2" width="30" height="40" rx="5"/>
      <rect width="100%" height="50%"/>
      <circle cx="50" cy="40" r="10"/>
      <ellipse cx="50" cy="40" rx="20" ry="10"/>
      <line x1="1" y1="2" x2="30" y2="40" stroke="red"/>
      <polyline points="0,0 10,20 30,5"/>
      <polygon points="0 0 10 20 30 5"/>`;
    expect(covers(svg(shapes))).toEqual([
      [10, 10, 20, 30],
      [1, 2, 30, 40],
      [1, 2, 30, 40],
      [0, 0, 100, 50],
      [40, 30, 20, 20],
      [30, 30, 40, 20],
      [1, 2, 29, 38],
      [0, 0, 30, 20],
      [0, 0, 30, 20],
    ]);
    // A line has nothing inside it to fill.
    expect(looks(svg(shapes))[6]).not.toHaveProperty("fills");
  });

  it("follows every transform, and the size it is asked at", () => {
    const box = '<rect width="10" height="20"/>';
    const moved = (transform: string) => covers(svg(`<g transform="${transform}">${box}</g>`))[0];
    expect(moved("translate(5)")).toEqual([5, 0, 10, 20]);
    expect(moved("translate(5 6) scale(2)")).toEqual([5, 6, 20, 40]);
    expect(moved("scale(2),translate(5,6)")).toEqual([10, 12, 20, 40]);
    expect(moved("rotate(90)")).toEqual([-20, 0, 20, 10]);
    expect(moved("rotate(180 5 10)")).toEqual([0, 0, 10, 20]);
    expect(moved("matrix(1 0 0 -1 0 20)")).toEqual([0, 0, 10, 20]);
    expect(moved("skewX(45)")).toEqual([0, 0, 30, 20]);
    const icon = svg(
      '<path stroke="#f00" d="M2 2h20"/>',
      'width="48" height="48" viewBox="0 0 24 24"',
    );
    expect(covers(icon)).toEqual([[4, 4, 40, 0]]);
    expect(looks(icon)[0]).toMatchObject({ strokes: { base: { color: "#ff0000", width: 2 } } });
  });

  it("takes the colors, from what holds a shape too", () => {
    const inside = `
      <g fill="none" stroke="currentColor" stroke-width="2" opacity=".5"><path d="M0 0h9v9"/></g>
      <path d="M0 0h9v9" style="fill:rgb(0 128 255 / 50%); fill-rule: evenodd" fill="red"/>
      <path d="M0 0h9v9" fill="tomato" fill-opacity="0.4" stroke="#123" stroke-dasharray="2 1"/>
      <path d="M0 0h9v9"/>`;
    const [line, tinted, dashed, plain] = looks(svg(inside, 'color="#0f5c5c"'));
    expect(line).toEqual({
      opacity: 0.5,
      strokes: { base: { order: "a0", color: "#0f5c5c", width: 2 } },
    });
    expect(tinted).toMatchObject({ fillRule: "evenodd", fills: { base: { color: "#0080ff80" } } });
    expect(dashed).toMatchObject({
      fills: { base: { color: "#ff6347", opacity: 0.4 } },
      strokes: { base: { color: "#112233", style: "dashed" } },
    });
    expect(plain).toEqual({ fills: { base: { order: "a0", kind: "solid", color: "#000000" } } });
  });

  it("tells when a rounded stroke becomes straight, only where that shows", () => {
    const round = 'stroke-linecap="round" stroke-linejoin="round"';
    const wasRound = (shape: string, more = "") =>
      read(svg(`<g stroke="red" fill="none" ${round} ${more}>${shape}</g>`)).wasRound;
    expect(wasRound('<path d="M0 0h9"/>')).toBe(true);
    expect(wasRound('<path d="M0 0h9v9z"/>')).toBe(true);
    expect(wasRound('<circle r="9"/>')).toBe(false);
    expect(wasRound('<circle r="9"/>', 'stroke-dasharray="2"')).toBe(true);
    expect(wasRound('<path d="M0 0h9" stroke-linecap="butt"/>')).toBe(false);
    expect(wasRound('<path d="M0 0h9v9" stroke="none" fill="red"/>')).toBe(false);
  });

  it("gives a shape the first color of its gradient, and tells it", () => {
    const { shapes, left, wasGradient } = read(
      svg(`<defs><linearGradient id="a"><stop stop-color="#0a0"/><stop stop-color="#00f"/>
        </linearGradient></defs><path d="M0 0h9v9" fill="url(#a)"/>`),
    );
    expect(shapes[0]!.props).toMatchObject({ fills: { base: { color: "#00aa00" } } });
    expect([left, wasGradient]).toEqual([0, true]);
    expect(read(svg('<path d="M0 0h9v9"/>')).wasGradient).toBe(false);
  });

  it("takes the colors of a gradient from the one it is made from, and stops if that never ends", () => {
    const { shapes } = read(
      svg(`<defs xmlns:xlink="http://www.w3.org/1999/xlink"><linearGradient id="a"><stop style="stop-color:#0a0"/></linearGradient>
        <radialGradient id="b" xlink:href="#a"/><linearGradient id="c" href="#d"/><linearGradient id="d" href="#c"/></defs>
        <path d="M0 0h9v9" fill="url(#b)"/><path d="M0 0h9v9" fill="url(#c)" stroke="red"/>`),
    );
    expect(shapes.map(({ props }) => props)).toMatchObject([
      { fills: { base: { color: "#00aa00" } } },
      { strokes: { base: { color: "#ff0000" } } },
    ]);
  });

  it("counts a shape whose only paint it cannot take", () => {
    const { shapes, left } = read(
      svg(`<path d="M0 0h9v9" fill="url(#missing)"/><path d="M0 0h9v9" fill="nonsense"/>
        <path d="M0 0h9v9" fill="oklch(1 0 0)"/>
        <path d="M0 0h9v9" fill="url(#missing)" stroke="red"/>`),
    );
    expect(left).toBe(3);
    expect(shapes).toHaveLength(2);
    expect(shapes[0]!.props).toMatchObject({ fills: { base: { color: "#ffffffff" } } });
  });

  it("leaves out in silence what shows nothing", () => {
    const { shapes, left } = read(
      svg(`<title>Two arrows</title><desc>x</desc><metadata><b/></metadata>
        <path d="M0 0h24v24H0z" fill="none"/><path d="M0 0h9v9" display="none"/>
        <g opacity="0"><path d="M0 0h9v9"/></g><path d="M0 0h9v9" visibility="hidden"/>
        <rect width="0" height="4"/><path/><path id="up" d="M0 0h9v9"/>`),
    );
    expect(shapes.map(({ props }) => props.name)).toEqual(["up"]);
    expect(left).toBe(0);
  });

  it("counts what shows, not the notes and definitions beside it", () => {
    const { left } = read(
      svg(`<sodipodi:namedview xmlns:sodipodi="http://sodipodi.sourceforge.net/x"><b/></sodipodi:namedview>
        <metadata><b/></metadata><script>1</script>
        <defs><linearGradient id="a"><stop/></linearGradient><filter id="f"/><clipPath id="part"><path d="M0 0h9"/></clipPath>
          <clipPath id="all"><rect width="100" height="100" fill="white"/></clipPath></defs>
        <g clip-path="url(#all)"><path d="M0 0h9v9"/></g>`),
    );
    expect(left).toBe(0);
    const shape = '<path d="M0 0h9v9"/>';
    for (const cut of ['clip-path="url(#part)"', 'style="mask: url(#m)"', 'filter="url(#f)"']) {
      const inside = `<clipPath id="part"><path d="M0 0h9"/></clipPath><g ${cut}>${shape}${shape}</g>`;
      expect(read(svg(inside)).left).toBe(1);
    }
    expect(read(svg(`<defs><style>path{fill:red}</style></defs>${shape}`)).left).toBe(1);
  });

  it("runs nothing, loads nothing, and says how much it left out", async () => {
    const { dataset } = document.documentElement;
    // It answers, since a browser does not list what it could not reach.
    const outside = `${location.origin}/design-svg-trap`;
    performance.clearResourceTimings();
    const ran = "document.documentElement.dataset.svgRan='yes'";
    const traps = [
      `<script>${ran}</script>`,
      `<script href="${outside}/a.js"/>`,
      `<foreignObject width="9" height="9"><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="${ran}"/><iframe src="${outside}/frame"/></body></foreignObject>`,
      `<image href="${outside}/a.png" width="9" height="9" onload="${ran}"/>`,
      `<image xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="${outside}/b.png" width="9" height="9"/>`,
      `<use href="${outside}/c.svg#a"/>`,
      `<style>@import url("${outside}/a.css"); path { fill: url("${outside}/d.svg#a") }</style>`,
      `<animate attributeName="d" begin="0s" onbegin="${ran}"/>`,
      `<set attributeName="fill" to="url(${outside}/e.svg#a)"/>`,
      `<a href="javascript:${ran}"><path d="M0 0h9v9"/></a>`,
      `<filter id="f"><feImage href="${outside}/f.png"/></filter>`,
      `<text>words</text>`,
      `<x:script xmlns:x="http://www.w3.org/1999/xhtml">${ran}</x:script>`,
    ];
    const shape = `<path d="M0 0h9v9" onclick="${ran}" onload="${ran}" filter="url(${outside}/g.svg#a)" fill="url(${outside}/h.svg#a) #0a0" style="mask:url(${outside}/i.svg#a)"/>`;
    const text = svg(`${traps.join("")}${shape}`, `onload="${ran}"`);
    const { shapes, left } = read(text);
    // Not the two scripts, the filter and the unknown one, which show nothing. The shape lacks its own.
    expect(left).toBe(traps.length - 4 + 1);
    expect(shapes).toHaveLength(1);
    // Nothing of the text comes along, only settings that are made here.
    expect(Object.keys(shapes[0]!.props)).toEqual(["fills"]);
    place(text);
    // Asked last, of the same place: it shows that one would be listed.
    await (await fetch(`${outside}/last`)).text();
    expect(dataset.svgRan).toBeUndefined();
    const asked = performance.getEntriesByType("resource").map(({ name }) => name);
    expect(asked.filter((name) => name.startsWith(outside))).toEqual([`${outside}/last`]);
  });

  it("refuses a text that stands for more than it says", () => {
    const entity = `<!DOCTYPE svg [<!ENTITY a "${"b".repeat(50)}">]><svg xmlns="http://www.w3.org/2000/svg"><title>&a;</title><path d="M0 0h9v9"/></svg>`;
    expect(problem(entity)).toBe("damaged");
    expect(problem(entity.replace('a "', 'a SYSTEM "file:///etc/hostname" "'))).toBe("damaged");
  });

  it("says what is wrong with one that cannot be drawn", () => {
    for (const text of ["<svg><path></svg>", "<svg", "<html><svg/></html>", `${svg("")}<svg/>`]) {
      expect(problem(text)).toBe("damaged");
    }
    expect(problem(svg(""))).toBe("empty");
    expect(problem(svg("<text>words</text>"))).toBe("empty");
    expect(problem(svg('<path d="M0 0h9v9"/>'.repeat(MOST_SHAPES + 1)))).toBe("too-many-shapes");
    expect(problem(svg(" ".repeat(3 * 1024 * 1024)))).toBe("too-large");
  });

  it("leaves out a shape whose numbers cannot be read, or go too far", () => {
    const { shapes, left } = read(
      svg(`<path d="M0 0h9v9"/><path d="hello"/><path d="M0 0H9e9V1"/>
        <path d="M0 0h9v9" transform="scale(1e9)"/><path d="M0 0h9v9" transform="turn(3)"/>
        <polygon points="0,0 a,b"/>`),
    );
    expect([shapes.length, left]).toEqual([1, 5]);
  });

  it("comes to an end, whatever is written", () => {
    const many = (text: string, times: number) => text.repeat(times);
    const digits = many("1", 1_000_000);
    const nested = `${many("<g>", 3000)}${many("</g>", 3000)}`;
    const gradients = Array.from(
      { length: 5000 },
      (_, index) =>
        `<linearGradient id="g${index}" href="#g${index + 1}"/><path d="M0 0h9" fill="url(#g${index})"/>`,
    );
    const texts = [
      svg(`<rect width="${digits}x" height="9"/>`),
      svg(`<path d="M0 0h9v9" transform="rotate(${digits}x)"/>`),
      svg(`<path d="M${digits}x"/>`),
      svg(`<path d="${many("M0 0h9v9", 200_000)}"/>`),
      svg(`<path d="M0 0h9v9" fill="${many("url(#", 200_000)}"/>`),
      svg(nested),
      svg(gradients.join("")),
      svg(many("<a/>", 400_000)),
      many("<svg ", 400_000),
    ];
    const drawn = [
      svg(`<path d="M0 0h9v9" transform="${many("rotate(1)", 200_000)}"/>`),
      svg(`<path d="M0 0h9v9" style="${many("fill:red;", 200_000)}"/>`),
    ];
    // One that took the square of its length would run past the time a test has.
    for (const text of texts) expect(Result.isFailure(readSvg(text))).toBe(true);
    for (const text of drawn) expect(Result.isSuccess(readSvg(text))).toBe(true);
  });

  it("reads a paint once, however it is spaced out", () => {
    // Read in every way there is, each of these runs far past the time a test has.
    const spaces = " ".repeat(20_000);
    const { shapes, left } = read(
      svg(`<path d="M0 0h9v9"/><path d="M0 0h9v9" fill="url(${spaces}x"/>
        <path d="M0 0h9v9" fill="url(#a)${spaces}x"/><path d="M0 0h9v9" style="fill:url(${spaces}x"/>`),
    );
    expect([shapes.length, left]).toEqual([1, 3]);
  });

  it("reads what many shapes inherit once, and counts them all", () => {
    const shape = '<path d="M0 0h9"/>';
    // Read again for each shape, it would run past the time a test has.
    const long = `url(${"#".repeat(1_000_000)}`;
    expect(problem(svg(`<g fill="${long}">${shape.repeat(15_000)}</g>`))).toBe("too-many-shapes");
    expect(problem(svg(`<g opacity="0">${shape.repeat(15_000)}</g>`))).toBe("too-many-shapes");
    const few = read(svg(`<path d="M0 0h9v9"/><g fill="${long}">${shape.repeat(400)}</g>`));
    expect([few.shapes.length, few.left]).toEqual([1, 400]);
    // One gradient with a lot in it and no color, that many others are made from.
    const made = Array.from(
      { length: 400 },
      (_, index) =>
        `<linearGradient id="g${index}" href="#all"/><path d="M0 0h9" fill="url(#g${index})"/>`,
    );
    const all = `<linearGradient id="all">${"<a/>".repeat(15_000)}</linearGradient>`;
    expect(problem(svg(`${all}${made.join("")}`))).toBe("empty");
  });

  it("puts a shape where its style says, or leaves it out", () => {
    const box = 'd="M0 0h10v20h-10z"';
    const styled = (style: string, more = "") =>
      covers(svg(`<path d="M0 0h1v1"/><path ${box} style="${style}" ${more}/>`))[1];
    expect(styled("transform: translate(5px, 6px)")).toEqual([5, 6, 10, 20]);
    expect(styled("transform: translateX(5px) scaleY(2)")).toEqual([5, 0, 10, 40]);
    expect(styled("transform: rotate(90deg)", 'transform="scale(9)"')).toEqual([-20, 0, 20, 10]);
    expect(styled("transform: none; transform-origin: center")).toEqual([0, 0, 10, 20]);
    expect(styled("rotate: none", 'transform-origin="5 5"')).toEqual([0, 0, 10, 20]);
    for (const style of [
      "transform: translate(50%)",
      "transform: rotate(1turn)",
      "transform: rotate(45)",
      "transform: scale(2); transform-origin: 5px 5px",
      "translate: 5px",
      "d: none; width: 5px",
    ]) {
      expect(styled(style)).toBeUndefined();
      expect(read(svg(`<path d="M0 0h1v1"/><path ${box} style="${style}"/>`)).left).toBe(1);
    }
    // Code copied from a page may turn the whole of it.
    const whole = (style: string) => `<svg style="${style}"><path ${box}/></svg>`;
    expect(covers(whole("width: 24px; transform: rotate(90deg)"))[0]!.slice(2)).toEqual([20, 10]);
    expect(read(whole("transform: rotate(1turn)")).left).toBe(1);
  });

  it("does not follow groups without end", () => {
    const depth = 200;
    const deep = `${"<g>".repeat(depth)}<path d="M0 0h9v9"/>${"</g>".repeat(depth)}`;
    expect(read(svg(`${deep}<path d="M0 0h9v9"/>`))).toMatchObject({ left: 1 });
  });

  it("puts the shapes together in the middle, where they were to each other", () => {
    const { operations, ids, left } = place(
      svg('<path id="a" d="M10 10h20v20h-20z"/><circle cx="60" cy="20" r="10"/>'),
    );
    expect([operations.length, ids.length, left]).toEqual([3, 1, 0]);
    const props = operations.map((each) => (each.type === "create" ? each.props : {}));
    expect(props[0]).toEqual({ name: "Pasted icons", x: 470, y: 290, width: 60, height: 20 });
    expect(props[1]).toMatchObject({ name: "a", x: 0, y: 0, width: 20, height: 20 });
    expect(props[2]).toMatchObject({ x: 40, y: 0, width: 20, height: 20 });
    for (const [index, type] of (["group", "path", "path"] as const).entries()) {
      expect(isKnown[type](props[index])).toBe(true);
    }
  });

  it("makes smaller what would not fit, its strokes too, and leaves one shape on its own", () => {
    const { operations } = place(
      svg('<path fill="none" stroke="#000" stroke-width="8" d="M0 0H1200V400"/>', ""),
    );
    const [only] = operations;
    expect(operations).toHaveLength(1);
    expect(only).toMatchObject({
      elementType: "path",
      parentId: "page",
      props: { name: "Pasted icons", x: 200, y: 200, width: 600, height: 200 },
    });
    const props = only?.type === "create" ? only.props : {};
    expect(props.strokes).toMatchObject({ base: { width: 4 } });
    expect(readDesignPath(String(props.data))).not.toBeNull();
  });
});
