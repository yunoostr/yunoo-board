import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import {
  CircleHelpIcon,
  DropletIcon,
  type IconComponent,
  Maximize2Icon,
  PanelsTopLeftIcon,
  SquareIcon,
  SquareSquareIcon,
} from "~/icons";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";

import { DesignNumberField, readNumber, readSize } from "../DesignFields";
import {
  alphaOf,
  castShadows,
  type DesignEffect,
  type DesignEntry,
  effectOf,
  entriesOf,
  gradientOf,
  isClear,
  isDesignBox,
  paintsBehind,
  withAlpha,
} from "../designPaint";
import { DesignColorFields } from "./DesignColorFields";
import { addEntry, canMove, type DesignWay, moveEntry, patchEntry } from "./designEntries";
import {
  addButton,
  DesignEntryRow,
  DesignSection,
  type DesignSectionProps,
  DesignSelect,
  DesignSwatch,
} from "./DesignStyleParts";

type EffectKind = DesignEffect["kind"];

const NEW: Readonly<Record<EffectKind, DesignProps>> = {
  shadow: { kind: "shadow", x: 0, y: 4, blur: 12, color: "#00000040" },
  "inner-shadow": { kind: "inner-shadow", x: 0, y: 2, blur: 6, color: "#00000040" },
  blur: { kind: "blur", radius: 4 },
  "background-blur": { kind: "background-blur", radius: 12 },
};
const ICONS: Readonly<Record<EffectKind, IconComponent>> = {
  shadow: SquareIcon,
  "inner-shadow": SquareSquareIcon,
  blur: DropletIcon,
  "background-blur": PanelsTopLeftIcon,
};
/** The effects that this version paints on an element of this type. */
const kindsFor = (type: string): ReadonlyArray<EffectKind> => [
  "shadow",
  ...(isDesignBox(type) ? (["inner-shadow"] as const) : []),
  "blur",
  ...(paintsBehind(type) ? (["background-blur"] as const) : []),
];
const FARTHEST_SPREAD = 10_000;
const readSpread = (text: string) => {
  const value = readNumber(text);
  return value === null || Math.abs(value) > FARTHEST_SPREAD ? null : value;
};

/** Whether a fill hides all that is behind the element. */
const isOpaque = ({ fills }: DesignProps) =>
  entriesOf(fills).some(({ isHidden, opacity, settings }) => {
    if (isHidden || opacity < 1) return false;
    const colors = gradientOf(settings)?.stops.map(({ color }) => color) ?? [settings.color];
    return colors.every((color) => typeof color === "string" && alphaOf(color) === 1);
  });

export function DesignEffectFields({
  element,
  saved,
  ...section
}: DesignSectionProps & {
  readonly element: DesignElement;
  readonly saved: DesignElement;
}) {
  const gt = useGT();
  const { disabled, onSet, onPreview } = section;
  const { type } = element;
  const effects = entriesOf(element.props.effects);
  const kinds = kindsFor(type);
  const labels: Readonly<Record<EffectKind, string>> = {
    shadow: gt`Drop shadow`,
    "inner-shadow": gt`Inner shadow`,
    blur: gt`Blur`,
    "background-blur": gt`Blur behind`,
  };
  const cast = new Set(castShadows(element.props.effects).map(({ id }) => id));
  const isLeftOut = ({ id, isHidden, settings }: DesignEntry) => {
    const effect = effectOf(settings);
    const isSeen = effect?.kind === "shadow" && !isHidden && !isClear(effect.color, 1);
    return isSeen && !isDesignBox(type) && !cast.has(id);
  };
  /** The place is worked out only once it is asked for. */
  const move = (id: string, way: DesignWay) =>
    canMove(effects, id, way)
      ? () => {
          const patch = moveEntry(saved.props, "effects", id, way);
          if (patch !== null) onSet(patch);
        }
      : null;
  return (
    <DesignSection
      title={gt({ context: "shadows and blurs of an element" })`Effects`}
      isEmpty={effects.length === 0}
      action={
        disabled ? null : (
          <Menu>
            <MenuTrigger render={addButton(gt`Add an effect`)} />
            <MenuPopup align="end">
              {kinds.map((kind) => (
                <MenuItem
                  key={kind}
                  onClick={() => onSet(addEntry(saved.props, "effects", NEW[kind]))}
                >
                  {labels[kind]}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        )
      }
    >
      <ul className="flex flex-col gap-0.5">
        {effects.toReversed().map((entry) => {
          const { id, settings, isHidden } = entry;
          const effect = effectOf(settings);
          const patch = (change: DesignProps) => patchEntry("effects", id, change);
          const name = effect === null ? gt`Other` : labels[effect.kind];
          return (
            <DesignEntryRow
              key={id}
              swatch={<DesignSwatch icon={effect === null ? CircleHelpIcon : ICONS[effect.kind]} />}
              label={
                effect === null || (kinds.includes(effect.kind) && !isLeftOut(entry))
                  ? name
                  : gt`${{ effect: name }}, not shown on this shape`
              }
              name={name}
              isHidden={isHidden}
              disabled={disabled}
              {...(effect !== null && {
                onHide: (hidden: boolean) => onSet(patch({ hidden: hidden ? true : null })),
                onMove: { forward: move(id, "forward"), backward: move(id, "backward") },
                onRemove: () => onSet({ effects: { [id]: null } }),
                onOpenChange: (open: boolean) => {
                  if (!open) onPreview(null);
                },
                children: (isClosing: boolean) => (
                  <EffectSettings
                    {...section}
                    effect={effect}
                    colorId={settings.colorId}
                    kinds={kinds.map((value) => ({ value, label: labels[value] }))}
                    hasSpread={isDesignBox(type)}
                    isCovered={isOpaque(element.props)}
                    isClosing={isClosing}
                    patch={patch}
                  />
                ),
              })}
            />
          );
        })}
      </ul>
      {effects.some(isLeftOut) ? (
        <p className="pt-1 text-muted-foreground text-xs">
          <T>
            This kind of shape shows only its front shadows, so the drawing stays fast. The others
            are kept.
          </T>
        </p>
      ) : null}
    </DesignSection>
  );
}

const isShadow = (kind: EffectKind) => kind === "shadow" || kind === "inner-shadow";

function EffectSettings({
  effect,
  colorId,
  kinds,
  hasSpread,
  isCovered,
  isClosing,
  disabled,
  onPreview,
  onSet,
  fileColors,
  patch,
}: DesignSectionProps & {
  readonly effect: DesignEffect;
  /** The saved color that a shadow follows. */
  readonly colorId: DesignProps[string] | undefined;
  readonly kinds: ReadonlyArray<{ readonly value: EffectKind; readonly label: string }>;
  readonly hasSpread: boolean;
  /** A fill lets nothing of what is behind through. */
  readonly isCovered: boolean;
  readonly isClosing: boolean;
  readonly patch: (change: DesignProps) => DesignProps;
}) {
  const gt = useGT();
  const set = (change: DesignProps) => onSet(patch(change));
  // A shadow and a blur have nothing in common to keep.
  const others = kinds.filter(({ value }) => isShadow(value) === isShadow(effect.kind));
  const kindField =
    others.length < 2 ? null : (
      <div className="col-span-2">
        <DesignSelect
          label={gt`Kind of effect`}
          value={effect.kind}
          choices={others}
          disabled={disabled}
          onChoose={(kind) => set({ kind })}
        />
      </div>
    );
  if (!("color" in effect)) {
    return (
      <div className="grid grid-cols-2 gap-2 p-3">
        {kindField}
        <DesignNumberField
          label={gt`Strength of the blur`}
          sign={<DropletIcon />}
          value={effect.radius}
          read={readSize}
          disabled={disabled}
          onCommit={(radius) => set({ radius })}
        />
        {effect.kind === "background-blur" && isCovered ? (
          <p className="col-span-2 text-muted-foreground text-xs">
            <T>Lower the opacity of the fill to see it.</T>
          </p>
        ) : null}
      </div>
    );
  }
  const { x, y, blur, spread, color } = effect;
  const alpha = alphaOf(color);
  return (
    <>
      <div className="grid grid-cols-2 gap-2 p-3">
        {kindField}
        <DesignNumberField
          label={gt`Horizontal offset`}
          sign="X"
          value={x}
          disabled={disabled}
          onCommit={(next) => set({ x: next })}
        />
        <DesignNumberField
          label={gt`Vertical offset`}
          sign="Y"
          value={y}
          disabled={disabled}
          onCommit={(next) => set({ y: next })}
        />
        <DesignNumberField
          label={gt`Strength of the blur`}
          sign={<DropletIcon />}
          value={blur}
          read={readSize}
          disabled={disabled}
          onCommit={(next) => set({ blur: next })}
        />
        {hasSpread ? (
          <DesignNumberField
            label={gt`Spread`}
            sign={<Maximize2Icon />}
            value={spread}
            read={readSpread}
            disabled={disabled}
            onCommit={(next) => set({ spread: next === 0 ? null : next })}
          />
        ) : null}
      </div>
      <DesignColorFields
        disabled={disabled}
        isClosing={isClosing}
        fileColors={fileColors}
        color={color.slice(0, 7)}
        opacity={alpha}
        opacityLabel={gt`Opacity`}
        onPreview={(next) =>
          onPreview(next === null ? null : patch({ color: withAlpha(next, alpha) }))
        }
        onCommit={(next) =>
          set({ color: next.length > 7 ? next.toLowerCase() : withAlpha(next, alpha) })
        }
        onOpacity={(next) =>
          set({ color: withAlpha(color, next), ...(colorId !== undefined && { colorId }) })
        }
        colorId={colorId}
        onLink={(link, also) =>
          onSet(patch({ ...link, color: withAlpha(link.color, alpha) }), also)
        }
      />
    </>
  );
}
