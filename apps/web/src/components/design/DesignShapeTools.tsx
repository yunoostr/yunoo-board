import type { DesignElement } from "@yunoo/contracts";
import { holdsDesignStates, isDesignComponent, isDesignCopy } from "@yunoo/shared/designCopies";
import { isDesignNote } from "@yunoo/shared/designNotes";
import { msg, type Msg, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  CircleDashedIcon,
  CircleIcon,
  ComponentIcon,
  DiamondIcon,
  FrameIcon,
  GroupIcon,
  HexagonIcon,
  ImageIcon,
  type LucideIcon,
  MinusIcon,
  MoveUpRightIcon,
  ShapesIcon,
  SplineIcon,
  SquareIcon,
  SquaresUniteIcon,
  StarIcon,
  StickyNoteIcon,
  TypeIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuShortcut, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import type { DesignShapeTool } from "./designChanges";

interface Kind {
  readonly label: string | Msg;
  readonly icon: LucideIcon;
}
export const SHAPE_TOOLS: ReadonlyArray<
  Kind & {
    readonly tool: DesignShapeTool;
    /** In small letters. Pressed with Shift when `shift` says so. */
    readonly key?: string;
    readonly shift?: boolean;
  }
> = [
  { tool: "rectangle", label: msg("Rectangle"), icon: SquareIcon, key: "r" },
  { tool: "ellipse", label: msg("Ellipse"), icon: CircleIcon, key: "o" },
  {
    tool: "line",
    label: msg({ context: "a straight line that is drawn" })`Line`,
    icon: MinusIcon,
    key: "l",
  },
  {
    tool: "arrow",
    label: msg({ context: "a line with a head" })`Arrow`,
    icon: MoveUpRightIcon,
    key: "l",
    shift: true,
  },
  { tool: "polygon", label: msg("Polygon"), icon: HexagonIcon },
  { tool: "star", label: msg({ context: "the shape" })`Star`, icon: StarIcon },
];

const OTHER_KINDS: Readonly<Record<string, Kind>> = {
  frame: { label: msg("Frame"), icon: FrameIcon },
  text: { label: msg({ context: "an element of a drawing" })`Text`, icon: TypeIcon },
  group: { label: msg({ context: "several elements held together" })`Group`, icon: GroupIcon },
  combination: {
    label: msg({ context: "one shape made of several" })`Combined shape`,
    icon: SquaresUniteIcon,
  },
  mask: {
    label: msg({ context: "a shape that cuts what is with it" })`Mask`,
    icon: CircleDashedIcon,
  },
  path: { label: msg({ context: "a free shape made of curves" })`Path`, icon: SplineIcon },
  image: { label: msg("Image"), icon: ImageIcon },
};
const COMPONENT: Kind = {
  label: msg({ context: "a drawing made once, whose copies follow it" })`Component`,
  icon: ComponentIcon,
};
const COPY: Kind = {
  label: msg({ context: "of a component, which it follows" })`Copy`,
  icon: DiamondIcon,
};
const UNKNOWN: Kind = { label: msg({ context: "of a drawing" })`Element`, icon: ShapesIcon };

export const NOTE: Kind = {
  label: msg({ context: "a sheet of color with words on it, in a drawing" })`Note`,
  icon: StickyNoteIcon,
};

export function elementKind(element: DesignElement): Kind {
  if (isDesignNote(element)) return NOTE;
  if (isDesignComponent(element) || holdsDesignStates(element)) return COMPONENT;
  if (isDesignCopy(element)) return COPY;
  const { type, props } = element;
  const isArrow = type === "line" && (props.start === "arrow" || props.end === "arrow");
  const tool = isArrow ? "arrow" : type;
  return (
    SHAPE_TOOLS.find((each) => each.tool === tool) ??
    (Object.hasOwn(OTHER_KINDS, type) ? OTHER_KINDS[type] : undefined) ??
    UNKNOWN
  );
}

const shortcutOf = ({ key, shift }: { readonly key?: string; readonly shift?: boolean }) =>
  key === undefined ? undefined : `${shift === true ? "⇧" : ""}${key.toUpperCase()}`;

/** The shape that was drawn last, and the others in a menu. */
export function ShapeTools({
  tool,
  disabled,
  onChoose,
}: {
  readonly tool: string;
  readonly disabled: boolean;
  readonly onChoose: (tool: DesignShapeTool) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const active = SHAPE_TOOLS.find((each) => each.tool === tool);
  const [last, setLast] = useState(SHAPE_TOOLS[0]!);
  // Its key chooses one too.
  if (active !== undefined && active !== last) setLast(active);
  const shown = active ?? last;
  return (
    <>
      <ToolButton
        icon={shown.icon}
        label={messages(shown.label)}
        shortcut={shortcutOf(shown)}
        active={active !== undefined}
        disabled={disabled}
        onClick={() => onChoose(shown.tool)}
      />
      <Menu>
        <MenuTrigger
          disabled={disabled}
          render={<Button size="icon-xs" variant="ghost-muted" aria-label={gt`Shapes`} />}
        >
          <ChevronDownIcon />
        </MenuTrigger>
        {/* The chosen tool draws with the canvas's keys: they go there, not back to this arrow. */}
        <MenuPopup side="top" align="center" sideOffset={10} finalFocus={false}>
          {SHAPE_TOOLS.map((each) => (
            <MenuItem key={each.tool} onClick={() => onChoose(each.tool)}>
              <each.icon />
              {messages(each.label)}
              <MenuShortcut>{shortcutOf(each)}</MenuShortcut>
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    </>
  );
}

export function ToolButton({
  icon: Icon,
  label,
  shortcut,
  active,
  disabled = false,
  onClick,
  className,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly shortcut: string | undefined;
  readonly active: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly className?: string;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon"
          className={className}
          variant={active ? "default" : "ghost"}
          aria-label={label}
          aria-pressed={active}
          aria-keyshortcuts={shortcut?.replace("⇧", "Shift+")}
          disabled={disabled}
          onClick={onClick}
        />
      }
      label={
        <span className="flex items-center gap-2">
          {label}
          {shortcut === undefined ? null : <Kbd>{shortcut}</Kbd>}
        </span>
      }
    >
      <Icon />
    </SharedTooltipTrigger>
  );
}
