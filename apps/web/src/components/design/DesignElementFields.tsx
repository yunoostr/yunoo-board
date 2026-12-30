import type { DesignElement, DesignOperation, DesignProps } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { MoveHorizontalIcon, RotateCwIcon, SquareRoundCornerIcon } from "lucide-react";
import type { ReactNode } from "react";

import { InputGroup, InputGroupAddon } from "~/components/ui/input-group";

import { cornerTo, sizeTo, updateOf } from "./designChanges";
import { colorOf, readColor } from "./designColor";
import { DesignColorPicker } from "./DesignColorPicker";
import { DesignField, readLength, readNumber, SideLetter } from "./DesignFields";
import { cornerIn, plainAngle } from "./designGeometry";
import type { DesignNode, DesignTree } from "./designTree";

const CORNERS = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;
/** The corners of a box: one number, null when they differ. */
function radiusOf({ corners }: DesignProps): number | null {
  const [first = 0, ...others] = CORNERS.map((corner) => {
    const radius =
      typeof corners === "object" && corners !== null && !Array.isArray(corners)
        ? (corners as DesignProps)[corner]
        : undefined;
    return typeof radius === "number" ? radius : 0;
  });
  return others.every((radius) => radius === first) ? first : null;
}

const shown = (value: number) => String(Math.round(value * 100) / 100);

/** The settings of the selected element. */
export function DesignElementFields({
  tree,
  node,
  saved,
  disabled,
  onChange,
  onPreview,
  onSet,
}: {
  readonly tree: DesignTree;
  readonly node: DesignNode;
  /** The element without the preview, which already has some of what a change adds. */
  readonly saved: DesignElement;
  readonly disabled: boolean;
  readonly onChange: (operations: ReadonlyArray<DesignOperation>) => void;
  /** Settings to show on the drawing without keeping them. Null shows it as it is. */
  readonly onPreview: (props: DesignProps | null) => void;
  readonly onSet: (props: DesignProps) => void;
}) {
  const gt = useGT();
  const { element, box } = node;
  const { type, props } = element;
  const corner = cornerIn(box);
  const isLine = type === "line";
  const radius = radiusOf(props);
  const color = colorOf(element);
  const colored = (next: string) => colorOf(saved)?.settingsFor(next) ?? {};
  const setCorners = (value: number) =>
    onSet({
      corners: value === 0 ? null : Object.fromEntries(CORNERS.map((each) => [each, value])),
    });
  return (
    // Another element starts with fields of its own, never with what was being typed for this one.
    <div key={element.id} className="flex flex-col gap-3 text-sm">
      {type === "frame" ? (
        <DesignField
          maxLength={200}
          disabled={disabled}
          aria-label={gt`Name`}
          value={typeof props.name === "string" ? props.name : ""}
          onCommit={(next) => {
            if (next.trim() !== "" && next.trim() !== props.name) onSet({ name: next.trim() });
          }}
        />
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        {(["x", "y"] as const).map((axis) => (
          <NumberField
            key={axis}
            label={axis === "x" ? gt`Horizontal position` : gt`Vertical position`}
            sign={axis.toUpperCase()}
            value={corner[axis]}
            read={readNumber}
            disabled={disabled}
            onCommit={(value) => onChange(cornerTo(node, axis, value))}
          />
        ))}
        {isLine ? (
          <NumberField
            label={gt`Length`}
            sign={<MoveHorizontalIcon />}
            value={box.width}
            read={readLength}
            disabled={disabled}
            onCommit={(value) => onChange(sizeTo(tree, node, "width", value))}
          />
        ) : type === "group" ? null : (
          (["width", "height"] as const).map((side) => (
            <NumberField
              key={side}
              label={side === "width" ? gt`Width` : gt`Height`}
              sign={<SideLetter side={side} />}
              value={box[side]}
              read={readLength}
              disabled={disabled}
              onCommit={(value) => onChange(sizeTo(tree, node, side, value))}
            />
          ))
        )}
        <NumberField
          label={gt`Rotation`}
          sign={<RotateCwIcon />}
          value={plainAngle(box.rotation)}
          read={readNumber}
          disabled={disabled}
          onCommit={(value) => {
            const rotation = plainAngle(value);
            onChange([updateOf(element, { rotation: rotation === 0 ? null : rotation })]);
          }}
        />
        {type === "frame" || type === "rectangle" ? (
          <NumberField
            label={gt`Rounded corners`}
            sign={<SquareRoundCornerIcon />}
            value={radius}
            read={(text) => {
              const value = readNumber(text);
              return value === null || value < 0 ? null : value;
            }}
            disabled={disabled}
            onCommit={setCorners}
          />
        ) : null}
      </div>
      {color === null ? null : (
        <div className="flex items-center gap-2">
          <DesignColorPicker
            color={color.isMixed ? null : color.color}
            disabled={disabled}
            onPreview={(next) => onPreview(next === null ? null : colored(next))}
            onCommit={(next) => onSet(colored(next))}
          />
          <DesignField
            disabled={disabled}
            spellCheck={false}
            aria-label={gt`Color`}
            value={color.isMixed ? "" : (color.color ?? "")}
            placeholder={color.isMixed ? gt`Mixed` : gt({ context: "no color" })`None`}
            onCommit={(next) => {
              const read = readColor(next);
              if (read !== null && (color.isMixed || read !== color.color?.toLowerCase())) {
                onSet(colored(read));
              }
            }}
          />
        </div>
      )}
    </div>
  );
}

function NumberField({
  label,
  sign,
  value,
  read,
  disabled,
  onCommit,
}: {
  readonly label: string;
  readonly sign: ReactNode;
  /** Null when there are several. */
  readonly value: number | null;
  readonly read: (text: string) => number | null;
  readonly disabled: boolean;
  readonly onCommit: (value: number) => void;
}) {
  const gt = useGT();
  const text = value === null ? "" : shown(value);
  return (
    <InputGroup>
      <InputGroupAddon>
        <span aria-hidden className="text-muted-foreground text-xs *:[svg]:size-3.5">
          {sign}
        </span>
      </InputGroupAddon>
      <DesignField
        inputMode="decimal"
        disabled={disabled}
        aria-label={label}
        value={text}
        placeholder={value === null ? gt`Mixed` : undefined}
        onCommit={(next) => {
          const typed = read(next);
          // What is shown is rounded: typed again, it changes nothing.
          if (typed !== null && shown(typed) !== text) onCommit(typed);
        }}
      />
    </InputGroup>
  );
}
