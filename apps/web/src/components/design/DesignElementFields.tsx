import type { DesignElement, DesignOperation } from "@yunoo/contracts";
import { isDesignCopy, readCopyPart } from "@yunoo/shared/designCopies";
import { isDesignGroup } from "@yunoo/shared/designElement";
import { isDesignNote } from "@yunoo/shared/designNotes";
import { designColorMode } from "@yunoo/shared/designLibrary";
import { useGT } from "gt-react";
import { MoveHorizontalIcon, RotateCwIcon } from "lucide-react";
import { type ReactNode, use } from "react";

import { DesignLayoutFields, DesignSizingMenu } from "./autolayout/DesignLayoutFields";
import { cornerTo, rewrite, sizeTo, updateOf } from "./designChanges";
import { DesignField, DesignNumberField, readLength, readNumber, SideLetter } from "./DesignFields";
import { cornerIn, plainAngle } from "./designGeometry";
import { type DesignNode, type DesignTree, layoutAround, lineHolds } from "./designTree";
import { DesignImageFields } from "./images/DesignImageFields";
import type { DesignImages } from "./images/useDesignImages";
import { ColorModeChoice } from "./library/ColorModeChoice";
import { DesignLibraryContext } from "./library/designLibrary";
import { DesignCornerFields } from "./style/DesignCornerFields";
import { DesignEffectFields } from "./style/DesignEffectFields";
import { DesignFillFields } from "./style/DesignFillFields";
import { DesignLineFields, DesignNoteFields } from "./style/DesignNoteFields";
import { DesignLayerFields } from "./style/DesignLayerFields";
import { DesignStrokeFields } from "./style/DesignStrokeFields";
import { DesignSection, type DesignSectionProps } from "./style/DesignStyleParts";
import type { WriteWithFont } from "./fonts/useFontWriter";
import { DesignTextFields } from "./style/DesignTextFields";

const FILLED = new Set([
  "frame",
  "rectangle",
  "ellipse",
  "polygon",
  "star",
  "path",
  "combination",
  "text",
]);
/** Not a text, whose stroke this version does not draw. */
const STROKED = new Set([
  "frame",
  "rectangle",
  "ellipse",
  "polygon",
  "star",
  "path",
  "combination",
  "line",
  "image",
]);

/** Whether a frame shows the saved colors as light or as dark. Nothing in a file that has none. */
function FrameColorsField({
  tree,
  element,
  disabled,
  onSet,
}: Pick<DesignSectionProps, "disabled" | "onSet"> & {
  readonly tree: DesignTree;
  readonly element: DesignElement;
}) {
  const gt = useGT();
  const library = use(DesignLibraryContext);
  const { colorMode } = element.props;
  if (library === null || (library.colors.length === 0 && colorMode === undefined)) return null;
  const elements = { get: (id: string) => tree.nodes.get(id)?.element };
  const around = designColorMode(elements, element.parentId);
  const title = gt`Colors of the frame`;
  return (
    <DesignSection title={title} isEmpty={false}>
      <ColorModeChoice
        label={title}
        mode={designColorMode(elements, element.id)}
        disabled={disabled}
        onChoose={(mode) => onSet({ colorMode: mode === around ? null : mode })}
      />
    </DesignSection>
  );
}

/** The settings of the selected element. The place and the size of a group are in `DesignBoxFields`. */
export function DesignElementFields({
  tree,
  node,
  saved,
  disabled,
  onChange,
  onPreview,
  onSet,
  fileColors,
  onOpenFill,
  placeOnDrawing,
  images,
  onFont,
  hasNotes,
}: DesignSectionProps & {
  readonly tree: DesignTree;
  readonly node: DesignNode;
  /** The element without the preview, which already has some of what a change adds. */
  readonly saved: DesignElement;
  readonly onChange: (operations: ReadonlyArray<DesignOperation>, isOnTop?: boolean) => void;
  readonly onOpenFill: (id: string | null) => void;
  readonly placeOnDrawing?: ((id: string) => ReactNode) | undefined;
  /** Null where no image can be added. */
  readonly images: DesignImages | null;
  readonly onFont: WriteWithFont;
  /** Whether the server keeps notes, and lines that bend or hang on elements. */
  readonly hasNotes: boolean;
}) {
  const gt = useGT();
  const { element, box } = node;
  const { type, props } = element;
  const corner = cornerIn(box);
  const isLine = type === "line";
  // Its component says where a part of a copy is, how it is laid out and how its letters look.
  const isPart = readCopyPart(element.id) !== null;
  const isOwnFrame = type === "frame" && !isPart && !isDesignCopy(element);
  const holds = lineHolds(tree, element);
  // What it hangs on says where a line goes.
  const isAttached = holds.from !== null || holds.to !== null;
  const isLaidOut = layoutAround(tree, element) !== null || isAttached;
  const isNote = isDesignNote(element);
  const sizing = { tree, node, disabled, onChange };
  const elements = { element, saved };
  const section = { disabled, onPreview, onSet, fileColors };
  return (
    // Another element starts with fields of its own, never with what was being typed for this one.
    <div key={element.id} className="flex flex-col gap-3 text-sm">
      {isOwnFrame ? (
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
      {isDesignGroup(type) || isPart ? null : (
        <div className="grid grid-cols-2 gap-2">
          {(["x", "y"] as const).map((axis) => (
            <DesignNumberField
              key={axis}
              label={axis === "x" ? gt`Horizontal position` : gt`Vertical position`}
              sign={axis.toUpperCase()}
              value={corner[axis]}
              read={readNumber}
              // Its frame says where it is.
              disabled={disabled || isLaidOut}
              onCommit={(value) => onChange(cornerTo(node, axis, value))}
            />
          ))}
          {isLine ? (
            <DesignNumberField
              label={gt`Length`}
              sign={<MoveHorizontalIcon />}
              value={box.width}
              read={readLength}
              disabled={disabled || isAttached}
              onCommit={(value) => onChange(sizeTo(tree, node, "width", value))}
              end={<DesignSizingMenu {...sizing} side="horizontal" />}
            />
          ) : (
            (["width", "height"] as const).map((side) => (
              <DesignNumberField
                key={side}
                label={side === "width" ? gt`Width` : gt`Height`}
                sign={<SideLetter side={side} />}
                value={box[side]}
                read={readLength}
                // A note is as tall as its words.
                disabled={disabled || (isNote && side === "height")}
                onCommit={(value) => onChange(sizeTo(tree, node, side, value))}
                end={
                  <DesignSizingMenu
                    {...sizing}
                    side={side === "width" ? "horizontal" : "vertical"}
                  />
                }
              />
            ))
          )}
          <DesignNumberField
            label={gt`Rotation`}
            sign={<RotateCwIcon />}
            value={plainAngle(box.rotation)}
            read={readNumber}
            disabled={disabled || isAttached}
            onCommit={(value) => {
              const rotation = plainAngle(value);
              onChange([updateOf(element, { rotation: rotation === 0 ? null : rotation })]);
            }}
          />
          {type === "frame" || type === "rectangle" || type === "image" ? (
            <DesignCornerFields element={element} disabled={disabled} onSet={onSet} />
          ) : null}
        </div>
      )}
      {isOwnFrame ? (
        <DesignLayoutFields
          tree={tree}
          element={element}
          disabled={disabled}
          onSet={onSet}
          onChange={onChange}
        />
      ) : null}
      {type === "frame" && !isPart ? (
        <FrameColorsField tree={tree} {...section} element={element} />
      ) : null}
      {isPart ? null : <DesignLayerFields element={element} disabled={disabled} onSet={onSet} />}
      {isNote && !isPart ? (
        <DesignNoteFields props={props} disabled={disabled} onSet={onSet} />
      ) : null}
      {isLine && !isPart && hasNotes ? (
        <DesignLineFields props={props} disabled={disabled} onSet={onSet} />
      ) : null}
      {type === "text" && !isPart ? (
        <DesignTextFields
          props={props}
          disabled={disabled}
          onSet={(patch, also = []) => onChange([...also, ...rewrite(tree, node, patch)])}
          onFont={(font) => onFont(element.id, font)}
        />
      ) : null}
      {type === "image" ? <DesignImageFields {...section} {...elements} images={images} /> : null}
      {FILLED.has(type) ? (
        <DesignFillFields
          {...section}
          {...elements}
          size={node.combined?.node.box ?? box}
          onOpenFill={onOpenFill}
          placeOnDrawing={placeOnDrawing}
          images={images}
        />
      ) : null}
      {STROKED.has(type) ? <DesignStrokeFields {...section} {...elements} /> : null}
      <DesignEffectFields {...section} {...elements} />
    </div>
  );
}
