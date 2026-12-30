/**
 * Components: a frame (`role: "component"`) that copies show, elements of type `instance` that say only
 * what they have of their own, by part. `expandDesignCopies` draws the parts, no elements of the file,
 * from the component as it is now. A frame of `role: "variants"` holds one component for each state.
 */
import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";

import { withLineEnds } from "./designArrows.ts";
import { mergeDesignProps } from "./designElement.ts";
import { editedRuns, textOf } from "./designRuns.ts";

type Json = DesignProps[string];
type Settings = { readonly [key: string]: Json };
type Elements = ReadonlyMap<string, DesignElement>;

const isSettings = (value: Json | undefined): value is Settings =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const DESIGN_COPY = "instance";
/** Whether an element is a copy, as the file has it or as `expandDesignCopies` gives it. */
export const isDesignCopy = ({ type, props }: Pick<DesignElement, "type" | "props">): boolean =>
  type === DESIGN_COPY || (type === "frame" && typeof props.component === "string");
export const isDesignComponent = ({
  type,
  props,
}: Pick<DesignElement, "type" | "props">): boolean =>
  type === "frame" && props.role === "component" && typeof props.component !== "string";

/** A frame that holds the states of a component. */
export const holdsDesignStates = ({
  type,
  props,
}: Pick<DesignElement, "type" | "props">): boolean => type === "frame" && props.role === "variants";
/** The frame that holds a component as one of its states. */
export function statesAround(
  elements: Elements,
  { parentId }: DesignElement,
): DesignElement | undefined {
  const holder = elements.get(parentId ?? "");
  return holder !== undefined && holdsDesignStates(holder) ? holder : undefined;
}

/** What a copy may have of its own in one of its parts. `text` stands for all the runs of a text. */
export const DESIGN_OVERRIDES = [
  "text",
  "fills",
  "strokes",
  "effects",
  "asset",
  "fit",
  "crop",
  "adjust",
] as const;
const OWN: ReadonlyArray<string> = DESIGN_OVERRIDES;
/** The name of the copy itself among its parts. */
export const DESIGN_WHOLE = ".";

/** What a part is called in every copy: a part inside a copy that the component holds has both names. */
const BETWEEN = "/";
const copyPartId = (copy: string, path: string) =>
  path === DESIGN_WHOLE ? copy : `${copy}${BETWEEN}${path}`;
/** Which copy of the file a part belongs to, and its name there. Null for an element of the file. */
export function readCopyPart(id: string): { readonly copy: string; readonly path: string } | null {
  const at = id.indexOf(BETWEEN);
  return at === -1 ? null : { copy: id.slice(0, at), path: id.slice(at + 1) };
}

/** What every copy calls each element of a component. */
function partNames(elements: ReadonlyArray<DesignElement>): (element: DesignElement) => string {
  const owners = new Map<string, string>();
  for (const { id, props } of elements) {
    if (typeof props.part !== "string") continue;
    const owner = owners.get(props.part);
    // One that was moved here from another state may be the same part as one of this state.
    if (owner === undefined || id < owner) owners.set(props.part, id);
  }
  for (const { id } of elements) owners.set(id, id);
  return ({ id, props: { part } }) =>
    typeof part === "string" && owners.get(part) === id ? part : id;
}

const WHOLE_IMAGE: Settings = { x: 0, y: 0, width: 1, height: 1 };
/** What says that there is none of a setting, whatever the component has. Null has the component's again. */
const noneOf = (key: string, seen: Json | undefined): Json =>
  key === "crop" ? WHOLE_IMAGE : isSettings(seen) ? {} : null;

/** A copy past this many parts is not drawn whole. The server refuses it long before. */
const MOST_PARTS = 10_000;

/** One element of a component, or of a copy in it, as a copy shows it. */
interface Part {
  readonly path: string;
  /** Null for what the component itself holds. */
  readonly holder: string | null;
  readonly order: string;
  readonly type: string;
  readonly props: DesignProps;
}
interface Template {
  readonly component: DesignElement;
  /** What a copy is called: a state is called as its component. */
  readonly name: Json | undefined;
  readonly parts: ReadonlyArray<Part>;
  /** All that it was made from: while they are the same objects, so is the template. */
  readonly sources: ReadonlyArray<object | null>;
}

/** What a copy never has from its component: where it is, and what is said of that one alone. */
const COMPONENT_ONLY = [
  "x",
  "y",
  "rotation",
  "hidden",
  "locked",
  "role",
  "preset",
  "part",
  "link",
  "track",
];
/** What says nothing of a part of a copy. */
const FILE_ONLY = ["locked", "role", "part"];

const omit = (props: DesignProps, keys: ReadonlyArray<string>): DesignProps =>
  Object.fromEntries(Object.entries(props).filter(([key]) => !keys.includes(key)));

/** What `copy` has of its own, by part. */
const overridesOf = ({ overrides }: DesignProps): Settings =>
  isSettings(overrides) ? overrides : {};

/** The sides of a text that follow its words: the size saved for others says nothing of these. */
const measured = ({ grow }: DesignProps): ReadonlyArray<string> =>
  grow === "width" ? ["width", "height"] : grow === "height" ? ["height"] : [];

const withoutColors = (runs: Settings): Settings =>
  Object.fromEntries(
    Object.entries(runs).map(([id, run]) => [
      id,
      isSettings(run) ? omit(run, ["color", "colorId"]) : run,
    ]),
  );

/** `props` with what a copy says instead. */
function withOwn(type: string, props: DesignProps, own: Json | undefined): DesignProps {
  if (!isSettings(own)) return props;
  const next: Record<string, Json> = { ...props };
  for (const [key, value] of Object.entries(own)) {
    if (key !== "text" && OWN.includes(key)) next[key] = value;
  }
  if (type !== "text") return next;
  // A part of a text may have a color of its own, which would hide the one that is said here.
  if (own.fills !== undefined && isSettings(props.runs)) next.runs = withoutColors(props.runs);
  if (typeof own.text !== "string") return next;
  const typed = mergeDesignProps({ runs: next.runs ?? {} }, { runs: editedRuns(next, own.text) });
  return omit({ ...next, ...typed }, measured(props));
}

/** The settings of a copy as a whole: those of its component, except where it says its own. */
function wholeProps(copy: DesignProps, template: Template | null): DesignProps {
  const { overrides: _overrides, ...said } = copy;
  if (template === null) return said;
  const { component, name } = template;
  const from = {
    ...omit(component.props, [...COMPONENT_ONLY, "name"]),
    ...(name !== undefined && { name }),
  };
  const own = withOwn("frame", from, overridesOf(copy)[DESIGN_WHOLE]);
  return mergeDesignProps(own, said);
}

/** The parts of a copy, with what it has of its own. */
const partsOf = (copy: DesignProps, { parts }: Template): ReadonlyArray<Part> => {
  const overrides = overridesOf(copy);
  if (Object.keys(overrides).length === 0) return parts;
  return parts.map((part) => {
    const props = withOwn(part.type, part.props, overrides[part.path]);
    return props === part.props ? part : { ...part, props };
  });
};

const templates = new WeakMap<DesignElement, Template>();
const drawn = new WeakMap<
  DesignElement,
  { readonly template: Template | null; readonly elements: ReadonlyArray<DesignElement> }
>();
const expanded = new WeakMap<Elements, Elements>();

const childrenIn = (elements: Elements) => {
  const held = new Map<string, Array<DesignElement>>();
  for (const element of elements.values()) {
    if (element.parentId === null) continue;
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element]);
    else siblings.push(element);
  }
  return held;
};

/** All that an element holds, at every level. */
function insideOf(
  held: ReadonlyMap<string, ReadonlyArray<DesignElement>>,
  id: string,
): ReadonlyArray<DesignElement> {
  const inside = [...(held.get(id) ?? [])];
  for (const element of inside) inside.push(...(held.get(element.id) ?? []));
  return inside;
}

/** All that a component holds, each parent before what it holds, with what copies call it. */
export function elementsInComponent(
  elements: Elements,
  id: string,
): ReadonlyArray<{ readonly element: DesignElement; readonly name: string }> {
  const inside = insideOf(childrenIn(elements), id);
  const nameOf = partNames(inside);
  return inside.map((element) => ({ element, name: nameOf(element) }));
}

/** Reads the components of a file, each once. */
function templatesIn(elements: Elements) {
  const held = childrenIn(elements);
  const known = new Map<string, Template | null>();
  const open = new Set<string>();
  const templateOf = (id: Json | undefined): Template | null => {
    if (typeof id !== "string") return null;
    const before = known.get(id);
    if (before !== undefined) return before;
    const component = elements.get(id);
    // One that holds itself is never saved. It would have no end.
    if (component === undefined || !isDesignComponent(component) || open.has(id)) return null;
    open.add(id);
    const states = statesAround(elements, component);
    const sources: Array<object | null> = [component, states ?? null];
    const parts: Array<Part> = [];
    const inside = insideOf(held, id);
    const nameOf = partNames(inside);
    const byId = new Map(inside.map((element) => [String(element.id), element]));
    /** What a line in it hangs on. Out of the component, a copy has nothing there. */
    const partOf = (target: string) => {
      const element = byId.get(target);
      return element === undefined ? null : nameOf(element);
    };
    const visit = (holderId: string, holder: string | null) => {
      for (const element of held.get(holderId) ?? []) {
        if (parts.length >= MOST_PARTS) return;
        sources.push(element);
        const { order, type } = element;
        const path = nameOf(element);
        if (type !== DESIGN_COPY) {
          // Nobody holds the parts of a copy: what is locked in the component is no hindrance here.
          const props = omit(withLineEnds(element, partOf), FILE_ONLY);
          parts.push({ path, holder, order, type, props });
          visit(element.id, path);
          continue;
        }
        const inner = templateOf(element.props.component);
        sources.push(inner);
        const props = wholeProps(element.props, inner);
        parts.push({ path, holder, order, type: "frame", props: omit(props, FILE_ONLY) });
        for (const part of inner === null ? [] : partsOf(element.props, inner)) {
          parts.push({
            ...part,
            props: withLineEnds(part, (end) => `${path}${BETWEEN}${end}`),
            path: `${path}${BETWEEN}${part.path}`,
            holder: part.holder === null ? path : `${path}${BETWEEN}${part.holder}`,
          });
        }
      }
    };
    visit(id, null);
    open.delete(id);
    const last = templates.get(component);
    const isSame =
      last !== undefined &&
      last.sources.length === sources.length &&
      last.sources.every((source, index) => source === sources[index]);
    const template = isSame
      ? last
      : { component, name: (states ?? component).props.name, parts, sources };
    templates.set(component, template);
    known.set(id, template);
    return template;
  };
  return templateOf;
}

/** An id of a part is made here alone and never sent, so it has none of the limits of a saved one. */
const idOfPart = (id: string) => id as DesignElementId;

function drawCopy(copy: DesignElement, template: Template | null): ReadonlyArray<DesignElement> {
  const before = drawn.get(copy);
  if (before !== undefined && before.template === template) return before.elements;
  const { id, version, props } = copy;
  const elements = [
    { ...copy, type: "frame", props: wholeProps(props, template) },
    ...(template === null ? [] : partsOf(props, template)).map((part) => ({
      id: idOfPart(copyPartId(id, part.path)),
      parentId: idOfPart(copyPartId(id, part.holder ?? DESIGN_WHOLE)),
      order: part.order,
      type: part.type,
      version,
      props: withLineEnds(part, (end) => copyPartId(id, end)),
    })),
  ];
  drawn.set(copy, { template, elements });
  return elements;
}

/**
 * The elements with each copy as the frame it shows, and its parts in it. Colors and text styles that
 * are saved for the file are still to be read: a copy takes those of the frame that it is in. An
 * element keeps its object while nothing it is made from changes, and a file without a copy is given
 * back as it is.
 */
export function expandDesignCopies(elements: Elements): Elements {
  const known = expanded.get(elements);
  if (known !== undefined) return known;
  let next: Map<string, DesignElement> | null = null;
  let templateOf: ReturnType<typeof templatesIn> | null = null;
  for (const element of elements.values()) {
    if (element.type !== DESIGN_COPY) continue;
    templateOf ??= templatesIn(elements);
    next ??= new Map(elements);
    for (const each of drawCopy(element, templateOf(element.props.component))) {
      next.set(each.id, each);
    }
  }
  const all = next ?? elements;
  expanded.set(elements, all);
  return all;
}

/** What makes `before` be `after`, as a patch. */
function replacing(before: Json | undefined, after: Json): Json {
  if (!isSettings(before) || !isSettings(after)) return after;
  return Object.fromEntries([
    ...Object.keys(before).flatMap((key) => (key in after ? [] : [[key, null] as const])),
    ...Object.entries(after).map(([key, value]) => [key, replacing(before[key], value)] as const),
  ]);
}

/** The change that makes settings, `before`, be others. */
export const patchBetween = (before: DesignProps, after: DesignProps): DesignProps =>
  Object.fromEntries(
    [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
      before[key] === after[key] ? [] : [[key, replacing(before[key], after[key] ?? null)]],
    ),
  );

/**
 * What a change of a copy, or of a part of one, does to the copy. `seen` is the element as
 * `expandDesignCopies` gives it. Null when only the component can be changed that way.
 */
export function copyPatch(
  copy: DesignElement,
  path: string,
  seen: DesignElement,
  patch: DesignProps,
): DesignProps | null {
  const said: Record<string, Json> = {};
  const own: Record<string, Json> = {};
  const before = overridesOf(copy.props)[path];
  const known = isSettings(before) ? before : {};
  const after = mergeDesignProps(seen.props, patch);
  // Typing may move a text by its size, which its component decides here.
  const follows = seen.type === "text" ? ["x", "y", "width", "height"] : [];
  for (const [key, value] of Object.entries(patch)) {
    if (key === "runs") {
      // The look of a stretch of the words is the component's.
      if (textOf(after) !== textOf(seen.props)) own.text = textOf(after);
      else if (patch.fills === undefined) return null;
    } else if (OWN.includes(key)) {
      const now = after[key];
      own[key] = replacing(known[key], now ?? noneOf(key, seen.props[key]));
    } else if (path === DESIGN_WHOLE) said[key] = wholeSetting(key, value);
    else if (!follows.includes(key)) return null;
  }
  if (Object.keys(own).length > 0) said.overrides = { [path]: own };
  return said;
}

const NO_LENGTH = { top: 0, right: 0, bottom: 0, left: 0 };
/** What a frame is that does not say it, for a copy whose component does. */
const UNSAID: Settings = {
  opacity: 1,
  blend: "normal",
  overflow: false,
  corners: { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 },
  sizing: { horizontal: "fixed", vertical: "fixed" },
  layout: {
    mode: "free",
    wrap: false,
    gap: 0,
    padding: NO_LENGTH,
    align: "start",
    justify: "start",
  },
};
/** Null takes a setting away: a copy then has to say so, or it would have its component's again. */
function wholeSetting(key: string, value: Json, unsaid: Settings = UNSAID): Json {
  const none = unsaid[key];
  if (value === null) return none ?? null;
  if (!isSettings(value) || !isSettings(none)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([inside, each]) => [inside, wholeSetting(inside, each, none)]),
  );
}

/**
 * What makes a copy the frame it shows, for good: a frame like any other, with real elements in it.
 * `idOf` gives each part its new id. A copy that the component holds stays one, with what this copy
 * says of it. The links to saved colors and text styles stay.
 */
export function detachedCopy(
  elements: Elements,
  copy: DesignElement,
  idOf: (path: string) => DesignElementId,
): ReadonlyArray<Omit<DesignElement, "version">> {
  const template = templatesIn(elements)(copy.props.component);
  const { component: _component, ...props } = wholeProps(copy.props, template);
  const { id: _id, version: _version, ...place } = copy;
  const made: Array<Omit<DesignElement, "version">> = [
    { ...place, id: idOf(DESIGN_WHOLE), type: "frame", props },
  ];
  if (template === null) return made;
  const overrides = overridesOf(copy.props);
  const held = childrenIn(elements);
  const all = insideOf(held, template.component.id);
  const nameOf = partNames(all);
  const byId = new Map(all.map((element) => [String(element.id), element]));
  const partOf = (target: string) => {
    const element = byId.get(target);
    return element === undefined ? null : idOf(nameOf(element));
  };
  const visit = (holder: DesignElement, path: string) => {
    for (const element of held.get(holder.id) ?? []) {
      const { order, type } = element;
      const name = nameOf(element);
      const id = idOf(name);
      const parentId = idOf(path);
      if (type !== DESIGN_COPY) {
        const own = withOwn(type, omit(withLineEnds(element, partOf), FILE_ONLY), overrides[name]);
        made.push({ id, parentId, order, type, props: own });
        visit(element, name);
        continue;
      }
      const inside = Object.entries(overrides).flatMap(([part, own]) =>
        part === name
          ? [[DESIGN_WHOLE, own] as const]
          : part.startsWith(name + BETWEEN)
            ? [[part.slice(name.length + 1), own] as const]
            : [],
      );
      const said = { ...overridesOf(element.props) };
      for (const [part, own] of inside) {
        const before = said[part];
        said[part] = isSettings(before) && isSettings(own) ? { ...before, ...own } : own;
      }
      made.push({
        id,
        parentId,
        order,
        type,
        props: { ...omit(element.props, ["part"]), ...(inside.length > 0 && { overrides: said }) },
      });
    }
  };
  visit(template.component, DESIGN_WHOLE);
  return made;
}

/**
 * What makes a copy show another component, as another state of its own. What it says of a part
 * follows to the part of the same id, else to the only one of that name and type.
 */
export function showComponent(
  elements: Elements,
  copy: DesignElement,
  component: string,
): DesignProps {
  const read = templatesIn(elements);
  const [from, to] = [read(copy.props.component), read(component)];
  const said = Object.entries(overridesOf(copy.props));
  if (from === null || to === null || said.length === 0) return { component };
  const there = new Set(to.parts.map(({ path }) => path));
  const alike = ({ parts }: Template, { type, props }: Part) =>
    parts.filter((part) => part.type === type && part.props.name === props.name);
  const overrides = said.flatMap(([path, own]) => {
    if (path === DESIGN_WHOLE || there.has(path)) return [];
    const part = from.parts.find((each) => each.path === path);
    if (part === undefined || typeof part.props.name !== "string") return [];
    const [twin, ...others] = alike(to, part);
    if (twin === undefined || others.length > 0 || alike(from, part).length > 1) return [];
    return [[path, null] as const, [twin.path, own] as const];
  });
  return {
    component,
    ...(overrides.length > 0 && { overrides: Object.fromEntries(overrides) }),
  };
}

/** All that a component draws, as text: the same text is the same look. Null when it is not there. */
export function componentLook(elements: Elements, id: string): string | null {
  const template = templatesIn(elements)(id);
  return template && JSON.stringify([template.component.props, template.parts]);
}

/** An element of a file as little of it as says what it shows. */
export interface DesignShown {
  readonly id: string;
  readonly parentId: string | null;
  /** The component that a copy shows. */
  readonly component?: string | undefined;
  readonly isComponent: boolean;
  /** It holds the states of a component. */
  readonly holdsStates?: boolean | undefined;
}
export const designShown = ({ id, parentId, type, props }: DesignElement): DesignShown => ({
  id,
  parentId,
  ...(type === DESIGN_COPY &&
    typeof props.component === "string" && { component: props.component }),
  isComponent: isDesignComponent({ type, props }),
  holdsStates: holdsDesignStates({ type, props }),
});

/**
 * The components that stay when `removed` goes, because a copy that stays shows them: each with all
 * it holds, and with its other states when they go together. Without those that another one holds.
 */
export function componentsThatStay(
  elements: Iterable<DesignShown>,
  removed: ReadonlySet<string>,
): { readonly tops: ReadonlyArray<string>; readonly staying: ReadonlySet<string> } {
  const all = new Map<string, DesignShown>();
  const held = new Map<string, Array<string>>();
  const copies: Array<DesignShown> = [];
  for (const element of elements) {
    all.set(element.id, element);
    if (element.component !== undefined) copies.push(element);
    if (!removed.has(element.id) || element.parentId === null) continue;
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element.id]);
    else siblings.push(element.id);
  }
  const staying = new Set<string>();
  const tops = new Set<string>();
  const queue = copies.filter(({ id }) => !removed.has(id)).map(({ component }) => component!);
  for (const id of queue) {
    if (!removed.has(id) || staying.has(id) || all.get(id)?.isComponent !== true) continue;
    const holder = all.get(all.get(id)!.parentId ?? "");
    const top = holder?.holdsStates === true && removed.has(holder.id) ? holder.id : id;
    tops.add(top);
    const inside = [top];
    for (const each of inside) {
      staying.add(each);
      // It is held by the one that was found later.
      if (each !== top) tops.delete(each);
      const { component } = all.get(each)!;
      if (component !== undefined) queue.push(component);
      inside.push(...(held.get(each) ?? []));
    }
  }
  return { tops: [...tops], staying };
}

/**
 * How many elements each component shows, copies in it counted whole. Null when one of them holds
 * itself, even through others.
 */
export function shownSizes(
  elements: ReadonlyArray<DesignShown>,
): ReadonlyMap<string, number> | null {
  const all = new Map(elements.map((element) => [element.id, element]));
  const own = new Map<string, number>();
  const uses = new Map<string, Map<string, number>>();
  for (const { id, isComponent } of elements) {
    if (!isComponent) continue;
    own.set(id, 0);
    uses.set(id, new Map());
  }
  if (own.size === 0) return own;
  for (const element of elements) {
    const seen = new Set<string>();
    for (let at = element.parentId; at !== null && !seen.has(at);) {
      seen.add(at);
      const shown = uses.get(at);
      if (shown !== undefined) {
        own.set(at, own.get(at)! + 1);
        const { component } = element;
        if (component !== undefined) shown.set(component, (shown.get(component) ?? 0) + 1);
      }
      at = all.get(at)?.parentId ?? null;
    }
  }
  const sizes = new Map<string, number>();
  const open = new Set<string>();
  const sizeOf = (id: string): number | null => {
    const known = sizes.get(id);
    if (known !== undefined) return known;
    if (open.has(id)) return null;
    open.add(id);
    let size = own.get(id) ?? 0;
    for (const [component, times] of uses.get(id) ?? []) {
      const inner = sizeOf(component);
      if (inner === null) return null;
      // Counted up to here only: a few levels of copies of copies would pass any number.
      size = Math.min(Number.MAX_SAFE_INTEGER, size + inner * times);
    }
    open.delete(id);
    sizes.set(id, size);
    return size;
  };
  for (const id of own.keys()) if (sizeOf(id) === null) return null;
  return sizes;
}
