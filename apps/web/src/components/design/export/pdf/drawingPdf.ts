/**
 * The drawing as a PDF of one page, made from the very elements of its SVG file: what one of them
 * holds, the other does. Shapes, gradients, cuts, blends and letters stay sharp at every size. What a
 * PDF has no words for is a picture in it: something blurred, a soft shadow, and a text with a
 * character that no font of the app holds.
 */
import type { DesignRect } from "../../designView";
import { drawingDocument } from "../drawingSvg";
import type { PreparedDrawing } from "../exportDrawing";
import { painted, svgAddress } from "../exportFile";
import type { Letter } from "./letters";
import type { ExportSheet } from "./paper";
import { num, nums, type PdfRef, pdfFile, pdfText } from "./pdfFile";
import { pdfLetters } from "./pdfLetters";
import { letterOperators, pathOperators, rectOperators } from "./pdfPath";

/** Pixels of a picture in a unit of the drawing at its own size: what a sharp printer shows. */
const PICTURE_SCALE = 4;
/** What is blurred by this much shows no more with more pixels. In units. */
const SOFT = 4;
const SOFT_SCALE = 2;
const MOST_PIXELS = 4096 * 4096;

const BLENDS: Readonly<Record<string, string>> = {
  multiply: "Multiply",
  screen: "Screen",
  overlay: "Overlay",
  darken: "Darken",
  lighten: "Lighten",
  "color-dodge": "ColorDodge",
  "color-burn": "ColorBurn",
  "hard-light": "HardLight",
  "soft-light": "SoftLight",
  difference: "Difference",
  exclusion: "Exclusion",
  hue: "Hue",
  saturation: "Saturation",
  color: "Color",
  luminosity: "Luminosity",
};
const BLEND_CLASS = "blend-";
/** Far past any drawing: what holds a group cuts it already. */
const ANYWHERE = "/BBox[-1000000 -1000000 1000000 1000000]";

const numberIn = (element: Element, name: string, other = 0) => {
  const value = Number.parseFloat(element.getAttribute(name) ?? "");
  return Number.isNaN(value) ? other : value;
};
/** The id in `url(#id)`. */
const NAMED = /^url\(#([^)]+)\)$/;
const rgbOf = (color: string) =>
  [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255);

export async function drawingPdf(drawing: PreparedDrawing, sheet: ExportSheet): Promise<Blob> {
  const source = drawingDocument(drawing);
  const root = source.documentElement;
  const file = pdfFile();
  const letters = pdfLetters(file);
  /** All that any part of the page uses, in one list. */
  const resources = file.reserve();
  const used = {
    ExtGState: new Map<string, string>(),
    Shading: new Map<string, string>(),
    XObject: new Map<string, string>(),
  };
  const use = (kind: keyof typeof used, first: string, what: string) => {
    const list = used[kind];
    const known = [...list].find(([, each]) => each === what);
    if (known !== undefined) return `/${known[0]}`;
    const name = `${first}${list.size + 1}`;
    list.set(name, what);
    return `/${name}`;
  };
  const state = (settings: string) => `${use("ExtGState", "G", `<<${settings}>>`)} gs`;
  const named = (element: Element, attribute: string): Element | null => {
    const id = NAMED.exec(element.getAttribute(attribute) ?? "")?.[1];
    if (id === undefined) return null;
    const found = source.getElementById(id);
    if (found === null) throw new Error("A part of the drawing is not there");
    return found;
  };

  const group = (content: string, colors: string) =>
    file.stream(
      `/Type/XObject/Subtype/Form${ANYWHERE}/Resources ${resources}/Group<</S/Transparency/I true/CS/${colors}>>`,
      content,
    );

  /** Paints what is cut out at the moment with a gradient. */
  const gradientOperators = async (gradient: Element): Promise<string> => {
    let before = 0;
    const stops = [...gradient.children].map((stop) => {
      const at = Math.min(1, Math.max(before, numberIn(stop, "offset")));
      before = at;
      return {
        at,
        color: rgbOf(stop.getAttribute("stop-color")!),
        opacity: [numberIn(stop, "stop-opacity", 1)],
      };
    });
    type Stop = (typeof stops)[number];
    const shading = (colors: string, valueOf: (stop: Stop, next: Stop) => number[]) => {
      const all = [{ ...stops[0]!, at: 0 }, ...stops, { ...stops.at(-1)!, at: 1 }];
      const steps = all.slice(1).flatMap((to, index) => {
        const from = all[index]!;
        const mix = `<</FunctionType 2/Domain[0 1]/N 1/C0[${nums(...valueOf(from, to))}]/C1[${nums(...valueOf(to, from))}]>>`;
        return to.at - from.at > 1e-6 ? [{ end: to.at, mix }] : [];
      });
      const ends = steps.slice(0, -1).map(({ end }) => end);
      const isLinear = gradient.tagName === "linearGradient";
      const line = isLinear
        ? ["x1", "y1", "x2", "y2"].map((name) => numberIn(gradient, name))
        : [
            numberIn(gradient, "cx"),
            numberIn(gradient, "cy"),
            0,
            numberIn(gradient, "cx"),
            numberIn(gradient, "cy"),
            numberIn(gradient, "r"),
          ];
      const made = file.add(
        `<</ShadingType ${isLinear ? 2 : 3}/ColorSpace/${colors}/Coords[${nums(...line)}]/Extend[true true]`,
        `/Function<</FunctionType 3/Domain[0 1]/Functions[${steps.map(({ mix }) => mix).join("")}]`,
        `/Bounds[${nums(...ends)}]/Encode[${steps.map(() => "0 1").join(" ")}]>>>>`,
      );
      return `${use("Shading", "S", made)} sh`;
    };
    // As in CSS, a clear color gives no tint to the one beside it.
    const color = shading("DeviceRGB", (stop, next) =>
      stop.opacity[0] === 0 ? next.color : stop.color,
    );
    if (stops.every(({ opacity }) => opacity[0] === 1)) return color;
    const mask = await group(
      shading("DeviceGray", (stop) => stop.opacity),
      "DeviceGray",
    );
    return `${state(`/SMask<</Type/Mask/S/Luminosity/G ${mask}>>`)}\n${color}`;
  };

  /** Fills an outline as its element says. */
  const filled = async (element: Element, outline: string, rule: string): Promise<string> => {
    const gradient = named(element, "fill");
    if (gradient !== null) {
      return `q\n${outline}\nW${rule} n\n${await gradientOperators(gradient)}\nQ`;
    }
    const color = element.getAttribute("fill") ?? "none";
    if (color === "none") return "";
    return `${colorOf(element, "fill")}\n${outline}\nf${rule}`;
  };
  const colorOf = (element: Element, name: "fill" | "stroke", used = name) => {
    const color = nums(...rgbOf(element.getAttribute(name)!));
    const opacity = num(numberIn(element, `${name}-opacity`, 1));
    return used === "fill"
      ? `${color} rg ${state(`/ca ${opacity}`)}`
      : `${color} RG ${state(`/CA ${opacity}`)}`;
  };

  const pathShape = async (path: Element): Promise<string> => {
    const outline = pathOperators(path.getAttribute("d")!);
    const rule = path.getAttribute("fill-rule") === "evenodd" ? "*" : "";
    const inside = await filled(path, outline, rule);
    if ((path.getAttribute("stroke") ?? "none") === "none") return inside;
    const dashes = (path.getAttribute("stroke-dasharray") ?? "").split(" ").filter(Boolean);
    return [
      inside,
      colorOf(path, "stroke"),
      `${num(numberIn(path, "stroke-width", 1))} w`,
      `[${nums(...dashes.map(Number))}]0 d`,
      `${path.getAttribute("stroke-linecap") === "round" ? 1 : 0} J`,
      outline,
      "S",
    ].join("\n");
  };

  /** A line under or through a text, as thick and as far as the browser has it. */
  const lineOperators = (
    kind: string,
    line: ReadonlyArray<Letter>,
    size: number,
    start: { x: number; y: number },
  ): string => {
    const [first] = line;
    const last = line.at(-1);
    if (first === undefined || last === undefined) return "";
    const thick = size / 10;
    const { font } = first.face;
    const ascent = (font.ascent / font.unitsPerEm) * size;
    const top = kind === "underline" ? Math.max(1, thick / 2) : -ascent / 3 - thick / 2;
    const end = last.x + last.advance;
    // It leaves out what goes down through it, with as much room on each side as it is thick.
    const gaps =
      kind === "underline" ? line.flatMap((letter) => gapOf(letter, size, top, thick)) : [];
    const pieces: Array<DesignRect> = [];
    let from = 0;
    for (const gap of [
      ...gaps.toSorted((one, other) => one.from - other.from),
      { from: end, to: end },
    ]) {
      if (gap.from > from) {
        pieces.push({ x: start.x + from, y: start.y + top, width: gap.from - from, height: thick });
      }
      from = Math.max(from, gap.to);
    }
    return pieces.map(rectOperators).join("\n");
  };

  const textShape = async (text: Element): Promise<string> => {
    const size = numberIn(text, "font-size", 16);
    const { lettersOf } = await import("./letters");
    const families = text.getAttribute("font-family")!.split(",");
    const laid =
      text.getAttribute("direction") === "rtl"
        ? null
        : await lettersOf(text.textContent, {
            families,
            size,
            weight: numberIn(text, "font-weight", 400),
            isItalic: text.getAttribute("font-style") === "italic",
            spacing: numberIn(text, "letter-spacing"),
          });
    if (laid === null) return pictured(text, regionOf(text, root), PICTURE_SCALE);
    const start = { x: numberIn(text, "x"), y: numberIn(text, "y") };
    const lines = (text.getAttribute("text-decoration") ?? "")
      .split(" ")
      .filter(Boolean)
      .map((kind) => lineOperators(kind, laid, size, start))
      .filter((line) => line !== "");
    const shown = letters.show(laid, size, start);
    if (named(text, "fill") === null) {
      // A letter that is made bolder has a stroke as well.
      return [
        colorOf(text, "fill"),
        colorOf(text, "fill", "stroke"),
        shown,
        ...lines.map((line) => `${line}\nf`),
      ].join("\n");
    }
    // The outlines themselves cut the gradient, and clear letters over them are there to select.
    const outlines = laid.map(({ face, glyph, x, y }) => {
      const unit = size / face.font.unitsPerEm;
      return letterOperators(glyph.path.commands, (point) => ({
        x: start.x + x + (point.x + point.y * face.lean) * unit,
        y: start.y + y - point.y * unit,
      }));
    });
    return [
      await filled(text, [...outlines, ...lines].join("\n"), ""),
      `${state("/ca 0")}\n${shown}`,
    ].join("\n");
  };

  /** The browser's own picture of an element, in its place. */
  const pictured = async (
    element: Element,
    region: DesignRect,
    wanted: number,
    parts: ReadonlyArray<Element> = [],
  ): Promise<string> => {
    const { x, y, width, height } = region;
    if (width <= 0 || height <= 0) return "";
    // As large as the sheet shows it, up to what a browser paints.
    const scale = Math.min(
      wanted * Math.max(1, (sheet.scale * 96) / 72),
      Math.sqrt(MOST_PIXELS / (width * height)),
    );
    const pixels = {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
    const alone = source.implementation.createDocument(root.namespaceURI, "svg");
    const outer = alone.documentElement;
    outer.setAttribute("width", String(pixels.width));
    outer.setAttribute("height", String(pixels.height));
    outer.setAttribute("viewBox", nums(x, y, width, height));
    outer.setAttribute("preserveAspectRatio", "none");
    const style = root.querySelector(":scope > style");
    if (style !== null) outer.append(alone.importNode(style, true));
    outer.append(...parts.map((part) => alone.importNode(part, true)));
    outer.append(alone.importNode(element, true));
    // A gradient or a cut that another part of the file holds.
    for (const each of outer.querySelectorAll("*")) {
      for (const { value } of each.attributes) {
        const id = NAMED.exec(value)?.[1];
        if (id === undefined || alone.getElementById(id) !== null) continue;
        outer.prepend(alone.importNode(source.getElementById(id)!, true));
      }
    }
    const address = svgAddress(new XMLSerializer().serializeToString(alone));
    const { data } = await painted(address, pixels, null, (_, context) =>
      context.getImageData(0, 0, pixels.width, pixels.height),
    );
    const image = await imageOf(data, pixels.width, pixels.height);
    if (image === null) return "";
    const place = `${nums(width, 0, 0, -height, x, y + height)} cm`;
    return ["q", place, `${use("XObject", "X", image)} Do`, "Q"].join("\n");
  };
  /** Null for a picture of nothing. */
  const imageOf = async (data: Uint8ClampedArray, width: number, height: number) => {
    const count = width * height;
    // Each line starts with a 2: what follows is the difference with the line above, which packs well.
    const colors = new Uint8Array(height * (width * 3 + 1));
    const alphas = new Uint8Array(height * (width + 1));
    let isSeen = false;
    const above = (at: number, part: number) =>
      at < width || data[(at - width) * 4 + 3] === 0 ? 0 : data[(at - width) * 4 + part]!;
    for (let at = 0; at < count; at++) {
      const row = Math.floor(at / width);
      const alpha = data[at * 4 + 3]!;
      if (at % width === 0) colors[row * (width * 3 + 1)] = alphas[row * (width + 1)] = 2;
      isSeen ||= alpha > 0;
      alphas[at + row + 1] = alpha - (at < width ? 0 : data[(at - width) * 4 + 3]!);
      for (let part = 0; part < 3; part++) {
        const value = alpha === 0 ? 0 : data[at * 4 + part]!;
        colors[at * 3 + part + row + 1] = value - above(at, part);
      }
    }
    if (!isSeen) return null;
    const settings = (space: string, parts: number) =>
      `/Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/${space}/BitsPerComponent 8/Interpolate true/DecodeParms<</Predictor 15/Colors ${parts}/Columns ${width}>>`;
    const mask = await file.stream(settings("DeviceGray", 1), alphas);
    return file.stream(`${settings("DeviceRGB", 3)}/SMask ${mask}`, colors);
  };

  /** What a filter leaves of an element: pictures of what is soft, and the rest as it is. */
  const throughFilter = async (element: Element, filter: Element, held: () => Promise<string>) => {
    const region = {
      x: numberIn(filter, "x"),
      y: numberIn(filter, "y"),
      width: numberIn(filter, "width"),
      height: numberIn(filter, "height"),
    };
    const blurs = [...filter.querySelectorAll("feGaussianBlur")];
    const scale =
      blurs.length > 0 && blurs.every((blur) => numberIn(blur, "stdDeviation") >= SOFT)
        ? SOFT_SCALE
        : PICTURE_SCALE;
    // Its place, its opacity and how it mixes are said around it.
    const plain = element.cloneNode(true) as Element;
    for (const name of ["transform", "opacity", "class"]) plain.removeAttribute(name);
    const own = filter.cloneNode(true) as Element;
    const last = own.lastElementChild;
    const front = last?.tagName === "feMerge" ? last.lastElementChild : null;
    if (front?.getAttribute("in") !== "SourceGraphic") {
      return pictured(plain, region, scale, [own]);
    }
    // Only shadows: they are the picture, and what casts them stays sharp in front.
    front.remove();
    return [await pictured(plain, region, scale, [own]), await held()].join("\n");
  };

  /** Where the element is, and with nothing of its color or opacity left for what comes next. */
  const placed = (element: Element, content: string) => {
    const place = element.getAttribute("transform");
    const moves = place === null ? [] : placeOperators(place);
    return content === "" ? "" : ["q", ...moves, content, "Q"].join("\n");
  };
  const drawn = async (elements: Iterable<Element>): Promise<string> => {
    const steps: Array<string> = [];
    for (const element of elements) steps.push(await shape(element));
    return steps.filter((step) => step !== "").join("\n");
  };
  const shape = async (element: Element): Promise<string> => {
    switch (element.tagName) {
      // Used where they are named.
      case "title":
      case "style":
      case "clipPath":
      case "filter":
      case "linearGradient":
      case "radialGradient":
        return "";
      case "path":
        return placed(element, await pathShape(element));
      case "text":
        return placed(element, await textShape(element));
      case "g":
        break;
      // Never left out without a word: something newer than this file is a picture.
      default:
        return pictured(element, regionOf(element, root), PICTURE_SCALE);
    }
    const held = () => drawn(element.children);
    const filter = named(element, "filter");
    const content = filter === null ? await held() : await throughFilter(element, filter, held);
    if (content === "") return "";
    const steps: Array<string> = [];
    const cut = named(element, "clip-path")?.firstElementChild;
    if (cut) {
      const rule = cut.getAttribute("clip-rule") === "evenodd" ? "*" : "";
      steps.push(pathOperators(cut.getAttribute("d")!), `W${rule} n`);
    }
    const opacity = numberIn(element, "opacity", 1);
    const classes = [...element.classList];
    const blend = classes.find((name) => name.startsWith(BLEND_CLASS));
    if (opacity === 1 && classes.length === 0) steps.push(content);
    else {
      const mode = blend === undefined ? "Normal" : BLENDS[blend.slice(BLEND_CLASS.length)]!;
      steps.push(
        state(`/ca ${num(opacity)}/BM/${mode}`),
        `${use("XObject", "X", await group(content, "DeviceRGB"))} Do`,
      );
    }
    return placed(element, steps.join("\n"));
  };

  const { area } = drawing;
  const { page, scale, x, y } = sheet;
  const content = [
    "q",
    `${nums(scale, 0, 0, -scale, x - area.x * scale, page.height - y + area.y * scale)} cm`,
    `${rectOperators(area)} W n`,
    // SVG's own, where PDF has 10.
    "4 M",
    await drawn(root.children),
    "Q",
  ].join("\n");
  const shown = await file.stream("", content);
  const fonts = await letters.finish();
  const listed = (entries: Iterable<readonly [string, string]>) =>
    [...entries].map(([name, what]) => `/${name} ${what}`).join("");
  file.fill(
    resources,
    `<</Font<<${listed(fonts)}>>`,
    ...Object.entries(used).map(([kind, entries]) => `/${kind}<<${listed(entries)}>>`),
    ">>",
  );
  const pages: PdfRef = file.reserve();
  const only = file.add(
    `<</Type/Page/Parent ${pages}/MediaBox[0 0 ${nums(page.width, page.height)}]/Resources ${resources}`,
    `/Contents ${shown}/Group<</S/Transparency/I true/CS/DeviceRGB>>>>`,
  );
  file.fill(pages, `<</Type/Pages/Count 1/Kids[${only}]>>`);
  const title = root.querySelector(":scope > title")?.textContent;
  const info = file.add(`<<${title ? `/Title ${pdfText(title)}` : ""}/Producer(Yunoo)>>`);
  const catalog = file.add(
    `<</Type/Catalog/Pages ${pages}/ViewerPreferences<</DisplayDocTitle ${title ? "true" : "false"}>>>>`,
  );
  return file.finish(catalog, info);
}

/** The moves and turns of `placeAttribute`. */
function placeOperators(place: string): ReadonlyArray<string> {
  return [...place.matchAll(/(translate|rotate)\(([^)]*)\)/g)].map(([, kind, said]) => {
    const [first = 0, x = 0, y = 0] = said!.split(" ").map(Number);
    if (kind === "translate") return `${nums(1, 0, 0, 1, first, x)} cm`;
    const angle = (first * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    return `${nums(cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y)} cm`;
  });
}

/** Where a letter crosses the line under it, from the start of the text. */
function gapOf({ face, glyph, x, y }: Letter, size: number, top: number, thick: number) {
  const unit = size / face.font.unitsPerEm;
  let here = { x: 0, y: 0 };
  const inBand: Array<number> = [];
  const add = (to: { x: number; y: number }) => {
    const [from, end] = [here, to].map((point) => ({
      x: x + (point.x + point.y * face.lean) * unit,
      y: y - point.y * unit,
    })) as [typeof here, typeof here];
    here = to;
    // The part of this side that is between the two edges of the line.
    const shares = [top, top + thick].map((edge) => (edge - from.y) / (end.y - from.y));
    const [enters, leaves] =
      end.y === from.y
        ? from.y > top && from.y < top + thick
          ? [0, 1]
          : [1, 0]
        : [Math.max(0, Math.min(...shares)), Math.min(1, Math.max(...shares))];
    if (enters! >= leaves!) return;
    inBand.push(...[enters!, leaves!].map((share) => from.x + (end.x - from.x) * share));
  };
  for (const { command, args } of glyph.path.commands) {
    if (command === "closePath") continue;
    const to = { x: args.at(-2)!, y: args.at(-1)! };
    if (command === "moveTo") here = to;
    else if (command === "lineTo") add(to);
    else {
      const handles = [here, ...pairs(args)];
      const STEPS = 8;
      for (let step = 1; step <= STEPS; step++) add(along(handles, step / STEPS));
    }
  }
  return inBand.length === 0
    ? []
    : [{ from: Math.min(...inBand) - thick, to: Math.max(...inBand) + thick }];
}
const pairs = (args: ReadonlyArray<number>) =>
  Array.from({ length: args.length / 2 }, (_, index) => ({
    x: args[index * 2]!,
    y: args[index * 2 + 1]!,
  }));
/** A point of a curve of any number of handles. */
const along = (
  points: ReadonlyArray<{ x: number; y: number }>,
  share: number,
): { x: number; y: number } =>
  points.length === 1
    ? points[0]!
    : along(
        points.slice(1).map((to, index) => {
          const from = points[index]!;
          return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
        }),
        share,
      );

/** Where an element shows, in its own space, with some room for letters that lean out of theirs. */
function regionOf(element: Element, root: Element): DesignRect {
  const host = document.createElement("div");
  Object.assign(host.style, { position: "fixed", width: "0", height: "0", visibility: "hidden" });
  const page = document.importNode(root, false) as Element as SVGSVGElement;
  const copy = document.importNode(element, true) as Element as SVGGraphicsElement;
  copy.removeAttribute("transform");
  page.append(copy);
  host.append(page);
  document.body.append(host);
  try {
    const { x, y, width, height } = copy.getBBox();
    const room = element.tagName === "text" ? numberIn(element, "font-size", 16) / 2 : 1;
    return { x: x - room, y: y - room, width: width + 2 * room, height: height + 2 * room };
  } finally {
    host.remove();
  }
}
