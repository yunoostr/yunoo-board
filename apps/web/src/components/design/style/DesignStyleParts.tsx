import type { DesignOperation, DesignProps } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import {
  BlendIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  type IconComponent,
  PlusIcon,
} from "~/icons";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "~/components/ui/select";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";

import { DesignField, DesignNumberField, readShare } from "../DesignFields";

/** What every section of the panel gets. */
export interface DesignSectionProps {
  readonly disabled: boolean;
  /** Settings to show on the drawing without keeping them. Null shows it as it is. */
  readonly onPreview: (props: DesignProps | null) => void;
  /** `also` is done in the same change, before it. */
  readonly onSet: (props: DesignProps, also?: ReadonlyArray<DesignOperation>) => void;
  /** The colors the file uses, worked out when they are asked for. */
  readonly fileColors: () => ReadonlyArray<string>;
}

export function DesignSection({
  title,
  isEmpty,
  action,
  children,
}: {
  readonly title: string;
  /** Its title alone is left, and stands back. */
  readonly isEmpty: boolean;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="-mx-4 flex flex-col gap-1.5 border-border border-t px-4 pt-2"
    >
      <div className="flex h-7 items-center justify-between">
        <h3 className={cn("font-medium text-xs", isEmpty && "text-muted-foreground")}>{title}</h3>
        {action}
      </div>
      {isEmpty ? null : children}
    </section>
  );
}

/** For the button of a section, or for what opens a menu there. */
export const addButton = (label: string, props: { readonly onClick?: () => void } = {}) => (
  <Button size="icon-xs" variant="ghost-muted" aria-label={label} {...props}>
    <PlusIcon />
  </Button>
);

/** 0.4 as 40 %, the way it is written here. */
export function useShare(digits = 0) {
  const format = new Intl.NumberFormat(useFormattingLocale(), {
    style: "percent",
    maximumFractionDigits: digits,
  });
  return (value: number) => format.format(value);
}

export function DesignOpacityField({
  label,
  value,
  disabled,
  onCommit,
}: {
  readonly label: string;
  readonly value: number;
  readonly disabled: boolean;
  readonly onCommit: (value: number) => void;
}) {
  const share = useShare();
  return (
    <DesignNumberField
      label={label}
      sign={<BlendIcon />}
      value={value}
      read={readShare}
      show={share}
      disabled={disabled}
      onCommit={onCommit}
    />
  );
}

export interface DesignChoice<Value extends string> {
  readonly value: Value;
  readonly label: string;
}
export function DesignSelect<Value extends string>({
  label,
  value,
  choices,
  disabled,
  onChoose,
}: {
  readonly label: string;
  /** Null when there are several. */
  readonly value: Value | null;
  readonly choices: ReadonlyArray<DesignChoice<Value>>;
  readonly disabled: boolean;
  readonly onChoose: (value: Value) => void;
}) {
  const gt = useGT();
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null && next !== value) onChoose(next);
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="min-w-0">
        <span className="min-w-0 truncate">
          {value === null ? gt`Mixed` : choices.find((choice) => choice.value === value)?.label}
        </span>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** A color or a picture of what an entry paints. */
export function DesignSwatch({
  paint,
  icon: Icon,
}: {
  readonly paint?: string | null;
  readonly icon?: IconComponent;
}) {
  return (
    <span
      aria-hidden
      className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-foreground/20 text-muted-foreground"
      style={paint == null ? undefined : { background: paint }}
    >
      {Icon === undefined ? null : <Icon className="size-3.5" />}
    </span>
  );
}

/**
 * One entry of a list: what it is, which opens its settings, whether it is seen, and its place. When
 * nothing can be changed it still says and shows it all.
 */
export function DesignEntryRow({
  swatch,
  label,
  name,
  isHidden,
  opacity,
  disabled,
  onHide,
  onOpacity,
  onMove,
  onRemove,
  onOpenChange,
  staysOpenFor,
  children,
}: {
  readonly swatch: ReactNode;
  readonly label: string;
  /** What it is, for its buttons: the label of a fill is only its color. */
  readonly name: string;
  readonly isHidden: boolean;
  /** Absent for what has none of its own. */
  readonly opacity?: number;
  readonly disabled: boolean;
  /** Absent for what cannot be changed here. */
  readonly onHide?: (isHidden: boolean) => void;
  readonly onOpacity?: (opacity: number) => void;
  /** Null at the end it is at. Absent for what has no order. */
  readonly onMove?: Readonly<Record<"forward" | "backward", (() => void) | null>>;
  readonly onRemove?: () => void;
  readonly onOpenChange?: (open: boolean) => void;
  /** A press outside that is part of the same work, as on the drawing. */
  readonly staysOpenFor?: (target: Element) => boolean;
  /** Its settings, in a popup. Absent when it has none to show. */
  readonly children?: (isClosing: boolean) => ReactNode;
}) {
  const gt = useGT();
  const share = useShare();
  const [open, setOpen] = useState(false);
  // Where the last press began. The canvas captures the pointer, so the click after a drag on it says
  // nothing of what was held.
  const pressed = useRef<EventTarget | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a listener on the window while the popup is open: the drawing is outside of it.
  useEffect(() => {
    if (!open) return;
    const onPress = ({ target }: PointerEvent) => {
      pressed.current = target;
    };
    window.addEventListener("pointerdown", onPress, true);
    return () => window.removeEventListener("pointerdown", onPress, true);
  }, [open]);
  const content = (
    <>
      {swatch}
      <span className={cn("min-w-0 flex-1 truncate", isHidden && "text-muted-foreground")}>
        {label}
      </span>
      {isHidden && (disabled || onHide === undefined) ? (
        <EyeOffIcon aria-label={gt`Hidden`} className="size-3.5 text-muted-foreground" />
      ) : null}
    </>
  );
  const canEditOpacity = !disabled && onOpacity !== undefined;
  return (
    <li className="flex h-7 items-center gap-0.5 text-xs pointer-coarse:h-10">
      {children === undefined ? (
        <span className="flex min-w-0 flex-1 items-center gap-2 px-1">{content}</span>
      ) : (
        <Popover
          open={open}
          onOpenChange={(next, details) => {
            const target = pressed.current;
            if (
              details.reason === "outside-press" &&
              target instanceof Element &&
              staysOpenFor?.(target) === true
            ) {
              details.cancel();
              return;
            }
            setOpen(next);
            onOpenChange?.(next);
          }}
        >
          <PopoverTrigger
            render={
              <button
                type="button"
                // An effect has no more to say than what it is.
                aria-label={label.startsWith(name) ? label : `${name}, ${label}`}
                className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent"
              />
            }
          >
            {content}
          </PopoverTrigger>
          <PopoverPopup side="left" align="start" sideOffset={12} padding="none" width="sm">
            <section aria-label={name}>{children(!open)}</section>
          </PopoverPopup>
        </Popover>
      )}
      {opacity === undefined ? null : canEditOpacity ? (
        <span className="w-15 shrink-0 pointer-coarse:w-16 [&_input]:px-1.5 [&_input]:text-end [&_input]:tabular-nums">
          <DesignField
            inputMode="decimal"
            aria-label={gt`Opacity of ${{ name }}`}
            value={share(opacity)}
            onCommit={(text) => {
              const typed = readShare(text);
              if (typed !== null && share(typed) !== share(opacity)) onOpacity(typed);
            }}
          />
        </span>
      ) : (
        <span className="shrink-0 px-1 text-muted-foreground tabular-nums">{share(opacity)}</span>
      )}
      {disabled || onHide === undefined ? null : (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={isHidden ? gt`Show ${{ name }}` : gt`Hide ${{ name }}`}
          onClick={() => onHide(!isHidden)}
        >
          {isHidden ? <EyeOffIcon /> : <EyeIcon />}
        </Button>
      )}
      {disabled || onRemove === undefined ? null : (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Actions for ${{ name }}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {onMove === undefined ? null : (
              <>
                <MenuItem disabled={onMove.forward === null} onClick={() => onMove.forward?.()}>
                  <T>Bring forward</T>
                </MenuItem>
                <MenuItem disabled={onMove.backward === null} onClick={() => onMove.backward?.()}>
                  <T>Send backward</T>
                </MenuItem>
                <MenuSeparator />
              </>
            )}
            <MenuItem onClick={onRemove}>
              <T>Remove</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      )}
    </li>
  );
}
