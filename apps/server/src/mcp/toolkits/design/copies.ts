/**
 * Components and their copies as a bot reads and writes them. A copy names its component, and has
 * its texts and what else it says of its own in `parts`, by the name of each part.
 */
import type { DesignElement, DesignElementId, DesignProps } from "@yunoo/contracts";
import {
  copyPatch,
  DESIGN_COPY,
  DESIGN_OVERRIDES,
  DESIGN_WHOLE,
  isDesignComponent,
  patchBetween,
  readCopyPart,
  showComponent,
} from "@yunoo/shared/designCopies";
import { mergeDesignProps, patchDesignProps } from "@yunoo/shared/designElement";
import { resolveDesign } from "@yunoo/shared/designLibrary";
import * as Result from "effect/Result";

import { fromBotSettings, type ImportedFonts, toBotSettings } from "./botSettings.ts";
import { componentName, type DesignTree } from "./designTree.ts";
import { isObject, type Json } from "./json.ts";
import { type SavedStyles, savedStylesIn } from "./savedStyles.ts";

type Elements = ReadonlyMap<string, DesignElement>;

/** The components on the pages, which a bot may name. A state is "Card/Hover". */
export const componentsNamed = (elements: Iterable<DesignElement>, tree: DesignTree) =>
  savedStylesIn(
    [...elements]
      .filter((element) => isDesignComponent(element) && isOnPage(tree, element))
      .map((element) => ({
        id: element.id,
        type: "component",
        props: { name: componentName(tree, element) ?? "" },
      })),
  );
const isOnPage = (tree: DesignTree, { type, parentId }: DesignElement): boolean => {
  if (parentId === null) return type === "page";
  const parent = tree.get(parentId);
  return parent !== undefined && isOnPage(tree, parent);
};

/** What each part of a copy is called: its name, or its id where another one has that name. */
const partsNamed = (seen: Elements, copy: string) => {
  const parts = [...seen.values()].flatMap((element) => {
    const part = readCopyPart(element.id);
    return part?.copy === copy ? [{ element, path: part.path }] : [];
  });
  const names = savedStylesIn(
    parts.map(({ element: { props }, path }) => ({
      // Never sent as an id of an element.
      id: path as DesignElementId,
      type: "part",
      props,
    })),
  );
  return { parts, names };
};

/** The settings of a part that a copy may have of its own, in the forms a bot uses. */
const OWN = [...DESIGN_OVERRIDES, "fill", "stroke", "runs"];
const SHORT: Readonly<Record<string, string>> = { fill: "fills", stroke: "strokes", runs: "text" };

/** `seen` has the copy as the frame it shows, and its parts. */
export function copyForBot(
  seen: Elements,
  { id, props: { overrides } }: DesignElement,
  components: SavedStyles,
  styles: SavedStyles,
): DesignProps {
  const { component, ...whole } = seen.get(id)?.props ?? {};
  const { parts, names } = partsNamed(seen, id);
  const own = isObject(overrides) ? overrides : {};
  const said = parts.flatMap(({ element: { type, props }, path }) => {
    const mine = own[path];
    const keys = isObject(mine) ? Object.keys(mine) : [];
    if (type === "text") keys.push("text");
    if (keys.length === 0) return [];
    const settings = Object.entries(toBotSettings(props, styles)).filter(
      ([key]) => OWN.includes(key) && keys.includes(SHORT[key] ?? key),
    );
    return [[names.labelOf(path)!, Object.fromEntries(settings)] as const];
  });
  return {
    ...(typeof component === "string" && {
      component: components.labelOf(component) ?? component,
    }),
    ...toBotSettings(whole, styles),
    ...(said.length > 0 && { parts: Object.fromEntries(said) }),
  };
}

/** What a bot sets on a copy, as the file has it, or why it is refused. */
export function copyFromBot(
  elements: Elements,
  copy: DesignElement,
  { component, parts, ...settings }: DesignProps,
  {
    assets,
    fonts,
    styles,
    components,
  }: {
    readonly assets: ReadonlySet<Json>;
    readonly fonts: ImportedFonts;
    readonly styles: SavedStyles;
    readonly components: SavedStyles;
  },
): Result.Result<DesignProps, string> {
  let now = copy;
  const take = (patch: DesignProps) => {
    now = { ...now, props: mergeDesignProps(now.props, patch) };
  };
  if (component !== undefined || copy.props.component === undefined) {
    const shown =
      typeof component === "string" ? components.find("component", component) : undefined;
    if (shown === undefined) {
      const labels = components.labels("component").slice(0, 20);
      return Result.fail(
        labels.length === 0
          ? 'component: this file has none. Give a frame role "component" first.'
          : `component: expected one of ${labels.join(", ")}.`,
      );
    }
    take(showComponent(elements, now, shown.id));
  }
  const setsWhole = Object.keys(settings).length > 0;
  // Drawn once: what a copy says of one part changes no other part.
  const seen =
    setsWhole || isObject(parts) ? resolveDesign(new Map([...elements, [copy.id, now]])) : elements;
  if (setsWhole) {
    const whole = seen.get(copy.id)!;
    const { component: _component, ...props } = whole.props;
    const patch = fromBotSettings("frame", props, settings, assets, fonts, styles);
    if (Result.isFailure(patch)) return patch;
    take(copyPatch(now, DESIGN_WHOLE, whole, patch.success) ?? {});
  }
  if (parts !== undefined && parts !== null) {
    const refused = (name: string, why: string) => Result.fail(`parts.${name}: ${why}`);
    if (!isObject(parts)) return Result.fail('parts: expected {"name of a part": {text, fill}}.');
    const { parts: all, names } = partsNamed(seen, copy.id);
    for (const [name, said] of Object.entries(parts)) {
      const path = names.find("part", name)?.id;
      const part = all.find((each) => each.path === path)?.element;
      if (path === undefined || part === undefined) {
        const labels = names.labels("part").slice(0, 20);
        return refused(name, `this copy has ${labels.length === 0 ? "none" : labels.join(", ")}.`);
      }
      if (said === null) {
        take({ overrides: { [path]: null } });
        continue;
      }
      if (!isObject(said))
        return refused(name, "expected its settings, or null for its component's.");
      const patch = fromBotSettings(part.type, part.props, said, assets, fonts, styles);
      if (Result.isFailure(patch)) return refused(name, patch.failure);
      const own = copyPatch(now, path, part, patch.success);
      if (own === null) {
        return refused(
          name,
          "a copy has only text, fill, stroke, effects and image of its own. Change the component for the rest: every copy follows it.",
        );
      }
      take(own);
    }
  }
  const patch = patchBetween(copy.props, now.props);
  const checked = patchDesignProps(DESIGN_COPY, copy.props, patch);
  return Result.isSuccess(checked)
    ? Result.succeed(patch)
    : Result.fail("This is no setting of a copy of a component.");
}
