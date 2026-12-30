import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { MinusIcon } from "lucide-react";
import { use } from "react";

import { DesignNumberField, readSize } from "../DesignFields";
import {
  type DesignStrokeAlign,
  type DesignStrokeStyle,
  entriesOf,
  isDesignBox,
  strokeAlignOf,
  strokeStyleOf,
} from "../designPaint";
import { colorName, DesignLibraryContext } from "../library/designLibrary";
import { DesignColorFields } from "./DesignColorFields";
import { addEntry, patchEntry } from "./designEntries";
import {
  addButton,
  DesignEntryRow,
  DesignSection,
  type DesignSectionProps,
  DesignSelect,
  DesignSwatch,
} from "./DesignStyleParts";

export function DesignStrokeFields({
  element,
  saved,
  ...section
}: DesignSectionProps & {
  readonly element: DesignElement;
  readonly saved: DesignElement;
}) {
  const gt = useGT();
  const { disabled, onSet, onPreview, fileColors } = section;
  const library = use(DesignLibraryContext);
  const strokes = entriesOf(element.props.strokes);
  const name = gt({ context: "the line around an element" })`Stroke`;
  const isLine = element.type === "line";
  const styles: ReadonlyArray<{ value: DesignStrokeStyle; label: string }> = [
    { value: "solid", label: gt({ context: "style of a line" })`Solid` },
    { value: "dashed", label: gt({ context: "style of a line" })`Dashed` },
    { value: "dotted", label: gt({ context: "style of a line" })`Dotted` },
  ];
  const aligns: ReadonlyArray<{ value: DesignStrokeAlign; label: string }> = [
    { value: "center", label: gt({ context: "where a stroke is on an edge" })`Center` },
    { value: "inside", label: gt({ context: "where a stroke is on an edge" })`Inside` },
    { value: "outside", label: gt({ context: "where a stroke is on an edge" })`Outside` },
  ];
  return (
    <DesignSection
      title={name}
      isEmpty={strokes.length === 0}
      action={
        // One is what a drawing needs. More of them, as a bot may draw, are all listed.
        disabled || strokes.length > 0
          ? null
          : addButton(gt`Add a stroke`, {
              onClick: () =>
                onSet(
                  addEntry(saved.props, "strokes", { color: "#808080", width: isLine ? 2 : 1 }),
                ),
            })
      }
    >
      <ul className="flex flex-col gap-2">
        {strokes.toReversed().map(({ id, settings, isHidden, opacity }) => {
          const { color, width } = settings;
          if (typeof color !== "string" || typeof width !== "number") return null;
          const patch = (change: DesignProps) => patchEntry("strokes", id, change);
          const set = (change: DesignProps) => onSet(patch(change));
          const setOpacity = (next: number) => set({ opacity: next === 1 ? null : next });
          return (
            <li key={id}>
              <ul>
                <DesignEntryRow
                  swatch={<DesignSwatch paint={color} />}
                  label={colorName(library, settings)}
                  name={name}
                  isHidden={isHidden}
                  opacity={opacity}
                  disabled={disabled}
                  onHide={(hidden) => set({ hidden: hidden ? true : null })}
                  onOpacity={setOpacity}
                  onRemove={() => onSet({ strokes: { [id]: null } })}
                  onOpenChange={(open) => {
                    if (!open) onPreview(null);
                  }}
                >
                  {(isClosing) => (
                    <DesignColorFields
                      disabled={disabled}
                      isClosing={isClosing}
                      fileColors={fileColors}
                      color={color}
                      opacity={opacity}
                      opacityLabel={gt`Opacity`}
                      onPreview={(next) => onPreview(next === null ? null : patch({ color: next }))}
                      onCommit={(next) => set({ color: next })}
                      onOpacity={setOpacity}
                      colorId={settings.colorId}
                      onLink={(link, also) => onSet(patch(link), also)}
                    />
                  )}
                </DesignEntryRow>
              </ul>
              <div className="grid grid-cols-2 gap-2 pt-1.5">
                <DesignNumberField
                  label={gt`Width of the stroke`}
                  sign={<MinusIcon />}
                  value={width}
                  read={readSize}
                  disabled={disabled}
                  onCommit={(next) => set({ width: next })}
                />
                <DesignSelect
                  label={gt`Style of the stroke`}
                  value={strokeStyleOf(settings)}
                  choices={styles}
                  disabled={disabled}
                  onChoose={(style) => set({ style: style === "solid" ? null : style })}
                />
                {/* On any other shape, a stroke is always centered on the edge. */}
                {isDesignBox(element.type) ? (
                  <DesignSelect
                    label={gt`Place of the stroke`}
                    value={strokeAlignOf(settings)}
                    choices={aligns}
                    disabled={disabled}
                    onChoose={(align) => set({ align: align === "center" ? null : align })}
                  />
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </DesignSection>
  );
}
