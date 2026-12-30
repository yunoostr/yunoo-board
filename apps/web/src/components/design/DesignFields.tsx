import { T, useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { DraftInput, type DraftInputProps } from "~/components/ui/draft-input";
import { Input } from "~/components/ui/input";
import { InputGroup, InputGroupAddon } from "~/components/ui/input-group";

import { DESIGN_PRESETS } from "./designPresets";
import type { DesignSize } from "./designView";
import { useDesignSize } from "./useDesignSize";
import { useUnsentText } from "./useUnsentText";

const LARGEST = 100_000;
const FARTHEST = 1_000_000;
/** The file takes no larger blur, spread or stroke. */
const MOST_BLUR = 10_000;
/** What was typed as a length, or null when it is none. Takes a decimal comma and spaces. */
export function readLength(text: string): number | null {
  const compact = text.replace(/\s/g, "").replace(",", ".");
  const value = compact === "" ? Number.NaN : Number(compact);
  return Number.isFinite(value) && value >= 1 && value <= LARGEST
    ? Math.round(value * 100) / 100
    : null;
}

/** What was typed as a position or an angle, or null when it is none. */
export function readNumber(text: string): number | null {
  const compact = text.replace(/\s/g, "").replace(",", ".").replace("−", "-").replace(/°$/, "");
  const value = compact === "" ? Number.NaN : Number(compact);
  return Number.isFinite(value) && Math.abs(value) <= FARTHEST
    ? Math.round(value * 100) / 100
    : null;
}

export interface NewDesignFrame extends DesignSize {
  /** Null for one without a format, which gets a number. */
  readonly name: string | null;
  readonly preset?: string;
}

/** The formats a frame can start from, and a free size. */
export function NewFrameChoices({
  disabled,
  onChoose,
}: {
  readonly disabled: boolean;
  readonly onChoose: (frame: NewDesignFrame) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const sizeText = useDesignSize();
  const [size, setSize] = useState({ width: "", height: "" });
  const width = readLength(size.width);
  const height = readLength(size.height);
  return (
    <div className="flex flex-col divide-y divide-border text-sm">
      {DESIGN_PRESETS.map((group) => (
        <section key={group.id} className="px-2 py-3">
          <h3 className="px-2 pb-1 font-medium text-xs">{messages(group.title)}</h3>
          {group.presets.map(({ id, label, icon: Icon, paper, ...preset }) => (
            <button
              key={id}
              type="button"
              disabled={disabled}
              onClick={() => onChoose({ ...preset, preset: id, name: messages(label) })}
              className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-64 pointer-coarse:h-10"
            >
              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{messages(label)}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {paper ?? sizeText.size(preset)}
              </span>
            </button>
          ))}
        </section>
      ))}
      <form
        className="px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (width !== null && height !== null) onChoose({ name: null, width, height });
        }}
      >
        <h3 className="pb-2 font-medium text-xs">
          <T context="a frame of any size">Free</T>
        </h3>
        <div className="flex items-center gap-2">
          {(["width", "height"] as const).map((side) => (
            <InputGroup key={side}>
              <InputGroupAddon>
                <SideLetter side={side} />
              </InputGroupAddon>
              <Input
                size="sm"
                inputMode="decimal"
                disabled={disabled}
                aria-label={side === "width" ? gt`Width` : gt`Height`}
                value={size[side]}
                onChange={(event) => setSize({ ...size, [side]: event.target.value })}
              />
            </InputGroup>
          ))}
          <Button
            type="submit"
            size="icon-sm"
            variant="ghost"
            disabled={disabled || width === null || height === null}
            aria-label={gt`Add a frame of this size`}
          >
            <PlusIcon />
          </Button>
        </div>
      </form>
    </div>
  );
}

export function SideLetter({ side }: { readonly side: "width" | "height" }) {
  return (
    <span aria-hidden className="text-muted-foreground text-xs">
      {side === "width" ? (
        <T context="one letter for Width">W</T>
      ) : (
        <T context="one letter for Height">H</T>
      )}
    </span>
  );
}

const shownNumber = (value: number) => String(Math.round(value * 100) / 100);

/** A number of the drawing, with its sign in front. */
export function DesignNumberField({
  label,
  sign,
  value,
  read = readNumber,
  show = shownNumber,
  disabled,
  onCommit,
  end,
}: {
  readonly label: string;
  readonly sign?: ReactNode;
  /** Null when there are several. */
  readonly value: number | null;
  readonly read?: (text: string) => number | null;
  readonly show?: (value: number) => string;
  readonly disabled: boolean;
  readonly onCommit: (value: number) => void;
  /** After the number, in its field. */
  readonly end?: ReactNode;
}) {
  const gt = useGT();
  const text = value === null ? "" : show(value);
  return (
    <InputGroup>
      {sign === undefined ? null : (
        <InputGroupAddon>
          <span aria-hidden className="text-muted-foreground text-xs *:[svg]:size-3.5">
            {sign}
          </span>
        </InputGroupAddon>
      )}
      <DesignField
        inputMode="decimal"
        disabled={disabled}
        aria-label={label}
        value={text}
        placeholder={value === null ? gt`Mixed` : undefined}
        onCommit={(next) => {
          const typed = read(next);
          // What is shown is rounded: typed again, it changes nothing.
          if (typed !== null && show(typed) !== text) onCommit(typed);
        }}
      />
      {end}
    </InputGroup>
  );
}

/** What was typed as a length that may be nothing, as a blur, or null when it is none. */
export function readSize(text: string): number | null {
  const value = readNumber(text);
  return value === null || value < 0 || value > MOST_BLUR ? null : value;
}

/** What was typed as a percentage, as a share: 40 for 0.4. Null when it is none. */
export function readShare(text: string): number | null {
  const value = readNumber(text.replace(/[%٪]/g, ""));
  return value === null ? null : Math.min(100, Math.max(0, value)) / 100;
}

/** Sends what is typed once, by Enter, by leaving it, or when it goes away. */
export function DesignField({ onCommit, ...props }: Omit<DraftInputProps, "size">) {
  const { field } = useUnsentText(onCommit);
  return <DraftInput {...props} {...field} size="sm" onCommit={onCommit} />;
}
