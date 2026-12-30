import type { DesignElements } from "@yunoo/client-runtime/state/design";
import { combineTime } from "@yunoo/shared/designCombine";
import { part, plural, T, useGT } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";

import { useCombining } from "../combine/useCombining";
import { pageOf } from "../cursor/cursorSpots";
import { boxAt, PAGE_SPACE, uprightAround } from "../designGeometry";
import { DesignShape } from "../DesignShape";
import {
  COMBINE_SLICE,
  type DesignNode,
  type DesignTree,
  designTree,
  placeOf,
} from "../designTree";
import { fitted } from "../designView";
import { type DesignImageSource, useLoadedImages } from "../images/imageFiles";
import { foundIn } from "../layers/layerRows";
import { useDesignFonts } from "../useDesignFonts";
import { componentsIn, DRAGGED_COMPONENT } from "./designCopies";

const PREVIEW = { width: 184, height: 84 };

/** The components of the file. A press puts a copy in the middle of what is seen, a drag where it ends. */
export function LibraryComponents({
  elements,
  source,
  disabled,
  onInsert,
}: {
  readonly elements: DesignElements;
  /** Null before the server is known. */
  readonly source: DesignImageSource | null;
  readonly disabled: boolean;
  readonly onInsert: (component: string) => void;
}) {
  const gt = useGT();
  const fonts = useDesignFonts();
  /** Null while the search is closed. */
  const [query, setQuery] = useState<string | null>(null);
  const { drawn } = useCombining(null, () => {
    const trees = new Map<string, DesignTree>();
    const isOver = combineTime(COMBINE_SLICE);
    const shown = componentsIn(elements).flatMap(({ element, name, states }) => {
      const page = pageOf(elements, element.id);
      if (page === null) return [];
      const tree = trees.get(page) ?? designTree(elements, page, fonts, isOver);
      trees.set(page, tree);
      const node = tree.nodes.get(element.id);
      return node === undefined ? [] : [{ tree, node, states, name: name ?? gt`Component` }];
    });
    return { shown, isPending: [...trees.values()].some(({ isPending }) => isPending) };
  });
  const components = drawn.shown;
  const isSearch = query !== null && query.trim() !== "";
  const shown = isSearch
    ? components.filter(({ name }) => foundIn(name, query) !== null)
    : components;
  const title = gt({ context: "drawings made once, whose copies follow them" })`Components`;
  const searchLabel = gt`Search the components`;
  return (
    <section aria-label={title}>
      <div className="flex h-8 items-center justify-between ps-2">
        {query === null ? (
          <>
            <h3 className="font-medium text-xs">{title}</h3>
            {components.length === 0 ? null : (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={searchLabel}
                onClick={() => setQuery("")}
              >
                <SearchIcon />
              </Button>
            )}
          </>
        ) : (
          <InputGroup>
            <InputGroupInput
              size="compact"
              type="search"
              autoFocus
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.key !== "Escape") return;
                // The library may be in a popup, which it would close.
                event.stopPropagation();
                setQuery(null);
              }}
            />
            <InputGroupAddon align="inline-end">
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Close the search`}
                onClick={() => setQuery(null)}
              >
                <XIcon />
              </Button>
            </InputGroupAddon>
          </InputGroup>
        )}
      </div>
      {components.length === 0 ? (
        <p className="px-2 text-muted-foreground text-xs">
          <T>Make a frame a component: its copies follow each change of it.</T>
        </p>
      ) : shown.length === 0 ? (
        <p className="px-2 text-muted-foreground text-xs">
          <T>No component has this name.</T>
        </p>
      ) : (
        <ul className="flex flex-col gap-2 px-2">
          {shown.map(({ tree, node, name, states }) => (
            <li key={node.element.id}>
              <ComponentCard
                tree={tree}
                node={node}
                name={name}
                states={states}
                source={source}
                disabled={disabled}
                onInsert={() => onInsert(node.element.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ComponentCard({
  tree,
  node,
  name,
  states,
  source,
  disabled,
  onInsert,
}: {
  readonly tree: DesignTree;
  readonly node: DesignNode;
  readonly name: string;
  readonly states: number;
  readonly source: DesignImageSource | null;
  readonly disabled: boolean;
  readonly onInsert: () => void;
}) {
  const gt = useGT();
  // Its page may not be the one that is open.
  useLoadedImages(source, tree);
  const place = placeOf(tree, node);
  const { x, y, zoom } = fitted(uprightAround(place), PREVIEW);
  return (
    <button
      type="button"
      aria-label={gt`Insert ${{ name }}`}
      disabled={disabled}
      draggable={!disabled}
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAGGED_COMPONENT, node.element.id);
        event.dataTransfer.effectAllowed = "copy";
      }}
      onClick={onInsert}
      className="group/component flex w-full cursor-pointer flex-col gap-1 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default"
    >
      <span
        aria-hidden
        className="flex w-full items-center justify-center overflow-hidden rounded-lg bg-accent/50 py-2 group-hover/component:bg-accent group-disabled/component:bg-accent/50"
      >
        <span className="pointer-events-none relative block shrink-0" style={PREVIEW}>
          <span
            className="absolute top-0 left-0 block origin-top-left"
            style={{
              transform: `translate(${PREVIEW.width / 2 - x * zoom}px, ${PREVIEW.height / 2 - y * zoom}px) scale(${zoom})`,
            }}
          >
            <DesignShape node={{ ...node, box: boxAt(PAGE_SPACE, place) }} writingId={null} />
          </span>
        </span>
      </span>
      <span className="flex gap-2 px-1 text-xs">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {states === 1 ? null : (
          <span className="shrink-0 text-muted-foreground">
            {gt`${plural({ count: states }, { one: part`${{ count: states }} variant`, other: part`${{ count: states }} variants` })}`}
          </span>
        )}
      </span>
    </button>
  );
}
