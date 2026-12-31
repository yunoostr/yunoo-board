import type { DesignElement, DesignOperation, DesignProps } from "@yunoo/contracts";
import {
  autoLayoutOf,
  type DesignAutoLayout,
  type DesignSide,
  type DesignSizing,
  sizingOf,
} from "@yunoo/shared/designLayout";
import { useGT } from "gt-react";
import {
  AlignHorizontalSpaceAroundIcon,
  AlignVerticalSpaceAroundIcon,
  ArrowDownIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  type IconComponent,
  PanelLeftDashedIcon,
  PanelTopDashedIcon,
  TextWrapIcon,
} from "~/icons";

import { InputGroupAddon } from "~/components/ui/input-group";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn, randomUUID } from "~/lib/utils";

import { DesignNumberField, readSize } from "../DesignFields";
import { type DesignNode, type DesignTree, layoutAround } from "../designTree";
import { DesignSection } from "../style/DesignStyleParts";
import { freeFrame, layOutFrame, sizeAs, sizingsFor } from "./autoLayout";

/** `isOnTop` is false for what changes several elements: over someone else's change, none of it is done. */
type OnChange = (operations: ReadonlyArray<DesignOperation>, isOnTop?: boolean) => void;

/** A choice at the end of a number: what the number follows. */
function FieldMenu<Value extends string>({
  label,
  value,
  shown,
  choices,
  disabled,
  onChoose,
}: {
  readonly label: string;
  readonly value: Value;
  /** In a word, beside the number. Nothing for the usual one. */
  readonly shown: string | null;
  readonly choices: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly disabled: boolean;
  readonly onChoose: (value: Value) => void;
}) {
  return (
    <InputGroupAddon align="inline-end" className="-me-2">
      <Menu>
        <MenuTrigger
          disabled={disabled}
          render={
            <button
              type="button"
              aria-label={shown === null ? label : `${label}, ${shown}`}
              className="flex h-5 cursor-pointer items-center rounded-sm px-0.5 text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none data-popup-open:text-foreground pointer-coarse:h-8"
            />
          }
        >
          {shown ?? <ChevronDownIcon className="size-3" />}
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuRadioGroup
            value={value}
            onValueChange={(next: Value) => {
              if (next !== value) onChoose(next);
            }}
          >
            {choices.map((choice) => (
              <MenuRadioItem key={choice.value} value={choice.value}>
                {choice.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
    </InputGroupAddon>
  );
}

/** What a side follows, in one short word. A fixed one is only its number. */
function useSizingWords(): Readonly<Record<DesignSizing, string | null>> {
  const gt = useGT();
  return {
    fixed: null,
    fill: gt({ context: "an element takes the room left in its frame" })`Fill`,
    hug: gt({ context: "an element is as large as its content, in one short word" })`Fit`,
  };
}

/** The words for the sides of an element that follow something, null for one that is a number. */
export function useFollowedSides() {
  const words = useSizingWords();
  return (tree: DesignTree, element: DesignElement) => {
    const holder = layoutAround(tree, element);
    // A free text always takes the room of its words: there its size says more.
    if (holder === null && autoLayoutOf(element) === null) return { width: null, height: null };
    const { horizontal, vertical } = sizingOf(element, holder);
    return { width: words[horizontal], height: words[vertical] };
  };
}

/** What the width or the height of an element follows. Nothing when it can only be a number. */
export function DesignSizingMenu({
  tree,
  node,
  side,
  disabled,
  onChange,
}: {
  readonly tree: DesignTree;
  readonly node: DesignNode;
  readonly side: DesignSide;
  readonly disabled: boolean;
  readonly onChange: OnChange;
}) {
  const gt = useGT();
  const words = useSizingWords();
  const offered = sizingsFor(tree, node, side);
  if (offered.length < 2) return null;
  const isWidth = side === "horizontal";
  const labels: Readonly<Record<DesignSizing, string>> = {
    fixed: isWidth ? gt`Fixed width` : gt`Fixed height`,
    fill: gt({ context: "an element takes the room left in its frame" })`Fill`,
    hug: gt`Fit to content`,
  };
  const value = sizingOf(node.element, layoutAround(tree, node.element))[side];
  return (
    <FieldMenu
      label={isWidth ? gt`What the width follows` : gt`What the height follows`}
      value={value}
      shown={words[value]}
      choices={offered.map((each) => ({ value: each, label: labels[each] }))}
      disabled={disabled}
      onChoose={(next) => {
        const operations = sizeAs(tree, node, side, next);
        onChange(operations, operations.length < 2);
      }}
    />
  );
}

const PLACES = ["start", "center", "end"] as const;
type Place = (typeof PLACES)[number];

/** Whether a frame lays out what it holds, and how. */
export function DesignLayoutFields({
  tree,
  element,
  disabled,
  onSet,
  onChange,
}: {
  readonly tree: DesignTree;
  readonly element: DesignElement;
  readonly disabled: boolean;
  readonly onSet: (props: DesignProps) => void;
  readonly onChange: OnChange;
}) {
  const gt = useGT();
  const layout = autoLayoutOf(element);
  const set = (settings: DesignProps) => onSet({ layout: settings });
  return (
    <DesignSection title={gt({ context: "of a frame" })`Layout`} isEmpty={false}>
      <ToggleGroup
        aria-label={gt({ context: "of a frame" })`Layout`}
        className="w-full"
        disabled={disabled}
        value={[layout === null ? "free" : "auto"]}
        onValueChange={([next]) => {
          if (next === "auto") onChange(layOutFrame(tree, element.id, randomUUID), false);
          else if (next === "free") onChange(freeFrame(tree, element.id), false);
        }}
      >
        <Toggle value="free" className="flex-1">
          {gt({ context: "a frame whose elements stay where they are put" })`Free`}
        </Toggle>
        <Toggle value="auto" className="flex-1">
          {gt({ context: "a frame that places its elements by itself" })`Automatic`}
        </Toggle>
      </ToggleGroup>
      {layout === null ? null : (
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <PlaceGrid layout={layout} disabled={disabled} onSet={set} />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Directions layout={layout} disabled={disabled} onSet={set} />
              <Gap layout={layout} disabled={disabled} onSet={set} />
            </div>
          </div>
          {layout.wrap ? (
            <DesignNumberField
              label={gt`Space between the lines`}
              sign={<AlignVerticalSpaceAroundIcon />}
              value={layout.crossGap}
              read={readSize}
              disabled={disabled}
              onCommit={(crossGap) => set({ crossGap })}
            />
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["left", "right", gt`Margins on the left and right`, PanelLeftDashedIcon],
                ["top", "bottom", gt`Margins at the top and bottom`, PanelTopDashedIcon],
              ] as const
            ).map(([start, end, label, Icon]) => (
              <DesignNumberField
                key={start}
                label={label}
                sign={<Icon />}
                value={layout.padding[start] === layout.padding[end] ? layout.padding[start] : null}
                read={readSize}
                disabled={disabled}
                onCommit={(value) => set({ padding: { [start]: value, [end]: value } })}
              />
            ))}
          </div>
        </div>
      )}
    </DesignSection>
  );
}

interface LayoutProps {
  readonly layout: DesignAutoLayout;
  readonly disabled: boolean;
  readonly onSet: (settings: DesignProps) => void;
}

function Directions({ layout, disabled, onSet }: LayoutProps) {
  const gt = useGT();
  const choices: ReadonlyArray<readonly [value: string, icon: IconComponent, label: string]> = [
    ["row", ArrowRightIcon, gt`Side by side`],
    ["column", ArrowDownIcon, gt`Below each other`],
    ["wrap", TextWrapIcon, gt`On several lines`],
  ];
  return (
    <ToggleGroup
      aria-label={gt`Direction`}
      className="w-full"
      disabled={disabled}
      value={[layout.wrap ? "wrap" : layout.direction]}
      onValueChange={([next]) => {
        if (next === undefined) return;
        onSet({ mode: next === "column" ? "column" : "row", wrap: next === "wrap" ? true : null });
      }}
    >
      {choices.map(([value, Icon, label]) => (
        <SharedTooltipTrigger
          key={value}
          label={label}
          render={<Toggle value={value} aria-label={label} className="min-w-0 flex-1" />}
        >
          <Icon />
        </SharedTooltipTrigger>
      ))}
    </ToggleGroup>
  );
}

function Gap({ layout, disabled, onSet }: LayoutProps) {
  const gt = useGT();
  const isSpread = layout.justify === "space-between";
  const spreadWord = gt({ context: "elements share the room left, in one short word" })`Spread`;
  return (
    <DesignNumberField
      label={gt`Space between the elements`}
      sign={
        layout.direction === "row" ? (
          <AlignHorizontalSpaceAroundIcon />
        ) : (
          <AlignVerticalSpaceAroundIcon />
        )
      }
      value={layout.gap}
      read={readSize}
      disabled={disabled}
      onCommit={(gap) => onSet({ gap })}
      end={
        <FieldMenu
          label={gt`What the space follows`}
          value={isSpread ? "spread" : "fixed"}
          shown={isSpread ? spreadWord : null}
          choices={[
            { value: "fixed", label: gt`Fixed space` },
            { value: "spread", label: gt`Spread over the frame` },
          ]}
          disabled={disabled}
          onChoose={(next) => onSet({ justify: next === "spread" ? "space-between" : null })}
        />
      }
    />
  );
}

/** Where all of it is put in the frame, when it does not fill it. */
function PlaceGrid({ layout, disabled, onSet }: LayoutProps) {
  const gt = useGT();
  const isRow = layout.direction === "row";
  const isSpread = layout.justify === "space-between";
  const across: Place = layout.align === "stretch" ? "start" : layout.align;
  const names = [
    [gt`Top left`, gt`Top`, gt`Top right`],
    [
      gt({ context: "a side of a frame" })`Left`,
      gt`Center`,
      gt({ context: "a side of a frame" })`Right`,
    ],
    [gt`Bottom left`, gt`Bottom`, gt`Bottom right`],
  ];
  return (
    <div
      role="group"
      aria-label={gt`Where the elements are in the frame`}
      className="grid size-16 shrink-0 grid-cols-3 rounded-lg bg-muted p-1 pointer-coarse:size-22"
    >
      {PLACES.flatMap((vertical, line) =>
        PLACES.map((horizontal, column) => {
          const [main, cross] = isRow ? [horizontal, vertical] : [vertical, horizontal];
          const isOn = across === cross && (isSpread || layout.justify === main);
          return (
            <button
              key={`${vertical} ${horizontal}`}
              type="button"
              disabled={disabled}
              aria-label={names[line]![column]}
              aria-pressed={isOn}
              onClick={() =>
                onSet({
                  align: cross === "start" ? null : cross,
                  ...(!isSpread && { justify: main === "start" ? null : main }),
                })
              }
              className="group flex cursor-pointer items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-64"
            >
              <span
                className={cn(
                  "size-1 rounded-full bg-muted-foreground/60 group-hover:bg-foreground",
                  isOn && "size-2.5 rounded-xs bg-primary group-hover:bg-primary",
                )}
              />
            </button>
          );
        }),
      )}
    </div>
  );
}
