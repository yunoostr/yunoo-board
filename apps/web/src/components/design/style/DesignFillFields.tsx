import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { CircleHelpIcon, ImageIcon, MoveHorizontalIcon, RotateCwIcon } from "lucide-react";
import { type ReactNode, use, useState } from "react";

import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { DesignNumberField, readLength, readNumber } from "../DesignFields";
import {
  alphaOf,
  type DesignEntry,
  type DesignGradient,
  fillLayer,
  gradientLine,
  gradientOf,
  isSettings,
  withAlpha,
} from "../designPaint";
import type { DesignSize } from "../designView";
import { ImageFillFields, ImageSwatch } from "../images/DesignImageFields";
import type { DesignImages } from "../images/useDesignImages";
import { colorName, DesignLibraryContext } from "../library/designLibrary";
import { DesignColorFields } from "./DesignColorFields";
import {
  addFill,
  canMove,
  type DesignFillKind,
  type DesignWay,
  fillsOf,
  gradientAngle,
  hasOwnColors,
  imagePatch,
  kindPatch,
  moveEntry,
  patchFill,
  roundedGradient,
  turnedGradient,
} from "./designEntries";
import { DesignStops, type DesignStopsPatch } from "./DesignStops";
import {
  addButton,
  DesignEntryRow,
  DesignSection,
  type DesignSectionProps,
  DesignSwatch,
} from "./DesignStyleParts";

const SWATCH = { width: 20, height: 20 };

export function DesignFillFields({
  element,
  saved,
  size,
  onOpenFill,
  placeOnDrawing,
  images,
  ...section
}: DesignSectionProps & {
  /** As it is shown, with what is being looked for. */
  readonly element: DesignElement;
  readonly saved: DesignElement;
  readonly size: DesignSize;
  /** The fill whose settings are open, for its gradient to be placed on the drawing. */
  readonly onOpenFill: (id: string | null) => void;
  /** For where the settings cover the drawing: it closes them and leaves the gradient there. */
  readonly placeOnDrawing?: ((id: string) => ReactNode) | undefined;
  /** Null where no image can be added. */
  readonly images: DesignImages | null;
}) {
  const gt = useGT();
  const { disabled, onSet } = section;
  const fills = fillsOf(element);
  const library = use(DesignLibraryContext);
  const isMixed = hasOwnColors(element);
  const front = fills.findLast(({ isHidden }) => !isHidden);
  /** The place is worked out only once it is asked for. */
  const move = (id: string, way: DesignWay) =>
    canMove(fills, id, way)
      ? () => {
          const patch = moveEntry(saved.props, "fills", id, way);
          if (patch !== null) onSet(patch);
        }
      : null;
  return (
    <DesignSection
      title={gt({ context: "what an element is filled with" })`Fill`}
      isEmpty={fills.length === 0}
      action={disabled ? null : addButton(gt`Add a fill`, { onClick: () => onSet(addFill(saved)) })}
    >
      <ul className="flex flex-col gap-0.5">
        {fills.toReversed().map((entry) => {
          const { id, settings, isHidden, opacity } = entry;
          const gradient = gradientOf(settings);
          const isSolid = settings.kind === "solid" && typeof settings.color === "string";
          const asset =
            settings.kind === "image" && typeof settings.asset === "string" ? settings.asset : null;
          // The letters of a text are not painted with an image.
          const isImage = asset !== null && element.type !== "text";
          const isKnown = isSolid || gradient !== null || isImage;
          const label =
            isMixed && entry === front
              ? gt`Mixed`
              : isSolid
                ? colorName(library, settings)
                : gradient !== null
                  ? gradient.kind === "linear"
                    ? gt({ context: "kind of gradient" })`Linear`
                    : gt({ context: "kind of gradient" })`Radial`
                  : settings.kind === "image"
                    ? gt`Image`
                    : gt`Other`;
          const set = (patch: DesignProps) => onSet(patchFill(saved, id, patch));
          return (
            <DesignEntryRow
              key={id}
              swatch={
                asset !== null ? (
                  <ImageSwatch asset={asset} />
                ) : isKnown ? (
                  <DesignSwatch paint={fillLayer({ ...entry, opacity: 1 }, SWATCH)} />
                ) : (
                  <DesignSwatch icon={settings.kind === "image" ? ImageIcon : CircleHelpIcon} />
                )
              }
              label={label}
              name={gt({ context: "what an element is filled with" })`Fill`}
              isHidden={isHidden}
              opacity={opacity}
              disabled={disabled}
              // What letters cannot be painted with, or what a newer version made, is shown and kept as it is.
              {...(isKnown && {
                onHide: (hidden: boolean) => set({ hidden: hidden ? true : null }),
                onOpacity: (next: number) => set({ opacity: next === 1 ? null : next }),
                ...(isSettings(saved.props.fills) &&
                  id in saved.props.fills && {
                    onMove: { forward: move(id, "forward"), backward: move(id, "backward") },
                    onRemove: () => onSet({ fills: { [id]: null } }),
                  }),
                onOpenChange: (open: boolean) => {
                  // Closed in the middle of a drag, nothing of it stays on the drawing.
                  if (!open) section.onPreview(null);
                  onOpenFill(open ? id : null);
                },
                staysOpenFor: (target: Element) =>
                  target.closest("[data-design-gradient]") !== null,
                children: (isClosing: boolean) => (
                  <FillSettings
                    {...section}
                    entry={entry}
                    size={size}
                    isClosing={isClosing}
                    patch={(change, latest = saved) => patchFill(latest, id, change)}
                    elementId={element.id}
                    images={element.type === "text" ? null : images}
                    placing={disabled ? null : placeOnDrawing?.(id)}
                  />
                ),
              })}
            />
          );
        })}
      </ul>
    </DesignSection>
  );
}

function FillSettings({
  entry: { settings, opacity },
  size,
  disabled,
  isClosing,
  onPreview,
  onSet,
  fileColors,
  patch,
  placing,
  elementId,
  images,
}: DesignSectionProps & {
  readonly entry: DesignEntry;
  readonly size: DesignSize;
  readonly isClosing: boolean;
  /** The settings of the element that change this fill. */
  readonly patch: (change: DesignProps, latest?: DesignElement) => DesignProps;
  readonly elementId: string;
  readonly images: DesignImages | null;
  /** Leads to the drawing, where the settings cover it. */
  readonly placing: ReactNode;
}) {
  const gt = useGT();
  const [stopId, setStopId] = useState<string | null>(null);
  const gradient = gradientOf(settings);
  const stop = gradient?.stops.find(({ id }) => id === stopId) ?? gradient?.stops[0];
  const linked = stop?.colorId === undefined ? {} : { colorId: stop.colorId };
  const isImage = settings.kind === "image";
  const kind: DesignFillKind = isImage ? "image" : (gradient?.kind ?? "solid");
  const look = (change: DesignProps | null) => onPreview(change === null ? null : patch(change));
  const set = (change: DesignProps) => onSet(patch(change));
  const colors = { disabled, isClosing, fileColors };
  const kinds: ReadonlyArray<{ value: DesignFillKind; label: string }> = [
    { value: "solid", label: gt({ context: "kind of fill, one plain color" })`Solid` },
    { value: "linear", label: gt({ context: "kind of gradient" })`Linear` },
    { value: "radial", label: gt({ context: "kind of gradient" })`Radial` },
    ...(images === null && !isImage ? [] : [{ value: "image", label: gt`Image` } as const]),
  ];
  const stopsPatch = (stops: DesignStopsPatch): DesignProps => ({ stops });
  return (
    <>
      <div className="p-3 pb-0">
        <ToggleGroup<DesignFillKind>
          aria-label={gt`Kind of fill`}
          className="w-full"
          disabled={disabled}
          value={[kind]}
          onValueChange={([next]) => {
            if (next === undefined || next === kind) return;
            if (next !== "image") set(kindPatch(settings, next));
            else images?.chooseFor(elementId, (asset, latest) => patch(imagePatch(asset), latest));
          }}
        >
          {kinds.map(({ value, label }) => (
            <Toggle key={value} value={value} className="flex-1">
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      {isImage ? (
        <ImageFillFields
          elementId={elementId}
          entry={{ settings, opacity }}
          images={images}
          disabled={disabled}
          patch={patch}
          onSet={set}
        />
      ) : gradient === null || stop === undefined ? (
        <div className={disabled ? undefined : "pt-3"}>
          <DesignColorFields
            {...colors}
            color={String(settings.color)}
            opacity={opacity}
            opacityLabel={gt`Opacity`}
            onPreview={(color) => look(color === null ? null : { color })}
            onCommit={(color) => set({ color })}
            onOpacity={(next) => set({ opacity: next === 1 ? null : next })}
            colorId={settings.colorId}
            onLink={(link, also) => onSet(patch(link), also)}
          />
        </div>
      ) : (
        <>
          <DesignStops
            stops={gradient.stops}
            selected={stop}
            disabled={disabled}
            isClosing={isClosing}
            onSelect={setStopId}
            onPreview={(stops) => look(stops === null ? null : stopsPatch(stops))}
            onCommit={(stops) => set(stopsPatch(stops))}
          />
          {placing}
          <div className={disabled ? undefined : "pt-3"}>
            <DesignColorFields
              key={stop.id}
              {...colors}
              color={stop.color}
              opacity={alphaOf(stop.color)}
              opacityLabel={gt`Opacity of this color`}
              onPreview={(color) =>
                look(color === null ? null : stopsPatch({ [stop.id]: { color } }))
              }
              onCommit={(color) => set(stopsPatch({ [stop.id]: { color } }))}
              onOpacity={(next) =>
                set(stopsPatch({ [stop.id]: { color: withAlpha(stop.color, next), ...linked } }))
              }
              colorId={stop.colorId}
              onLink={(link, also) => onSet(patch(stopsPatch({ [stop.id]: link })), also)}
            >
              {gradient.kind === "linear" ? (
                <DesignNumberField
                  label={gt`Angle`}
                  sign={<RotateCwIcon />}
                  value={gradientAngle(gradient, size)}
                  read={(text) => {
                    const value = readNumber(text);
                    return value === null ? null : ((value % 360) + 360) % 360;
                  }}
                  show={(value) => `${Math.round(value * 10) / 10}°`}
                  disabled={disabled}
                  onCommit={(value) => set(turnedGradient(value, size))}
                />
              ) : (
                <RoundFields gradient={gradient} size={size} disabled={disabled} onSet={set} />
              )}
            </DesignColorFields>
          </div>
        </>
      )}
    </>
  );
}

/** Where a radial gradient is, for who does not place it on the drawing. */
function RoundFields({
  gradient,
  size,
  disabled,
  onSet,
}: {
  readonly gradient: DesignGradient;
  readonly size: DesignSize;
  readonly disabled: boolean;
  readonly onSet: (change: DesignProps) => void;
}) {
  const gt = useGT();
  const { from, length } = gradientLine(gradient, size);
  const set = (change: Parameters<typeof roundedGradient>[2]) =>
    onSet(roundedGradient(gradient, size, change));
  return (
    <>
      <DesignNumberField
        label={gt`Horizontal position of the center`}
        sign="X"
        value={from.x}
        disabled={disabled}
        onCommit={(next) => set({ x: next })}
      />
      <DesignNumberField
        label={gt`Vertical position of the center`}
        sign="Y"
        value={from.y}
        disabled={disabled}
        onCommit={(next) => set({ y: next })}
      />
      <DesignNumberField
        label={gt`Radius`}
        sign={<MoveHorizontalIcon />}
        value={length}
        read={readLength}
        disabled={disabled}
        onCommit={(next) => set({ radius: next })}
      />
    </>
  );
}
