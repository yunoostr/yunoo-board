import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { CropIcon, ReplaceIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { Button } from "~/components/ui/button";

import type { DesignEntry } from "../designPaint";
import {
  DesignOpacityField,
  DesignSection,
  type DesignSectionProps,
  DesignSelect,
  DesignSwatch,
} from "../style/DesignStyleParts";
import { useLookedFor } from "../style/useLookedFor";
import { useDesignSize } from "../useDesignSize";
import { retryImage } from "./imageFiles";
import { useImageFile, useIsImageLost } from "./imageStore";
import { type DesignAdjustment, adjustOf, type DesignImageFit, fitOf } from "./imageLayout";
import type { DesignImages } from "./useDesignImages";

const FARTHEST = 100;

/** The panel of an image element: which one it is, how it fills its frame, and its light and colors. */
export function DesignImageFields({
  element,
  saved,
  images,
  disabled,
  onPreview,
  onSet,
}: DesignSectionProps & {
  /** As it is shown, with what is being looked for. */
  readonly element: DesignElement;
  readonly saved: DesignElement;
  readonly images: DesignImages | null;
}) {
  const gt = useGT();
  const { asset } = element.props;
  const known = typeof asset === "string" ? asset : null;
  const file = useImageFile(known ?? "");
  const values = adjustOf(element.props.adjust);
  const isAdjusted = Object.values(adjustOf(saved.props.adjust)).some((value) => value !== 0);
  const canChoose = !disabled && images !== null;
  const slider = (setting: DesignAdjustment, label: string) => {
    const patch = (value: number): DesignProps => ({ adjust: { [setting]: value } });
    return (
      <ImageSlider
        label={label}
        value={values[setting]}
        disabled={disabled}
        onPreview={(value) => onPreview(value === null ? null : patch(value))}
        onCommit={(value) => onSet(patch(value))}
      />
    );
  };
  return (
    <>
      <DesignSection title={gt`Image`} isEmpty={false}>
        <ImageShown asset={known} />
        <div className="grid grid-cols-2 gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!canChoose}
            onClick={() => images?.chooseFor(element.id, (next) => ({ asset: next }))}
          >
            <ReplaceIcon />
            {known === null ? <T>Choose…</T> : <T>Replace</T>}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!canChoose || file === null}
            onClick={() => images?.onCrop(element.id)}
          >
            <CropIcon />
            <T context="cuts the edges of an image">Crop</T>
          </Button>
        </div>
        <FitSelect
          fit={fitOf(element.props.fit)}
          disabled={disabled}
          onChoose={(fit) => onSet({ fit })}
        />
      </DesignSection>
      <DesignSection
        title={gt({ context: "light, contrast and color of an image" })`Adjustments`}
        isEmpty={false}
        action={
          isAdjusted && !disabled ? (
            <Button size="xs" variant="ghost-muted" onClick={() => onSet({ adjust: null })}>
              <T>Reset</T>
            </Button>
          ) : null
        }
      >
        {slider("brightness", gt({ context: "how bright an image is" })`Light`)}
        {slider("contrast", gt`Contrast`)}
        {slider("saturation", gt({ context: "how strong the colors of an image are" })`Color`)}
      </DesignSection>
    </>
  );
}

/** The settings of a fill that is an image. */
export function ImageFillFields({
  elementId,
  entry: { settings, opacity },
  images,
  disabled,
  patch,
  onSet,
}: Pick<DesignSectionProps, "disabled"> & {
  readonly elementId: string;
  readonly entry: Pick<DesignEntry, "settings" | "opacity">;
  readonly images: DesignImages | null;
  /** The settings of an element that change this fill, on the element as it is by then. */
  readonly patch: (change: DesignProps, element?: DesignElement) => DesignProps;
  readonly onSet: (change: DesignProps) => void;
}) {
  const gt = useGT();
  const { asset } = settings;
  return (
    <div className="flex flex-col gap-2 p-3">
      <ImageShown asset={typeof asset === "string" ? asset : null} />
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || images === null}
        onClick={() =>
          images?.chooseFor(elementId, (next, element) => patch({ asset: next }, element))
        }
      >
        <ReplaceIcon />
        <T>Replace</T>
      </Button>
      <FitSelect
        fit={fitOf(settings.fit)}
        canTile
        disabled={disabled}
        onChoose={(fit) => onSet({ fit })}
      />
      <DesignOpacityField
        label={gt`Opacity`}
        value={opacity}
        disabled={disabled}
        onCommit={(next) => onSet({ opacity: next === 1 ? null : next })}
      />
    </div>
  );
}

/** A small view of an image, for the list of fills. */
export function ImageSwatch({ asset }: { readonly asset: string }) {
  const file = useImageFile(asset);
  return <DesignSwatch paint={file === null ? null : `url("${file.url}") center / cover`} />;
}

function ImageShown({ asset }: { readonly asset: string | null }) {
  const gt = useGT();
  const sizeText = useDesignSize();
  const file = useImageFile(asset ?? "");
  const isLost = useIsImageLost(asset ?? "");
  let said: ReactNode = null;
  if (asset === null) said = <T>No image yet</T>;
  else if (file !== null) said = gt`${{ size: sizeText.size(file.size) }} px`;
  else if (isLost) said = <T>This image could not be loaded.</T>;
  return (
    <div className="flex items-center gap-3 text-xs">
      <div className="size-14 shrink-0 rounded-md border border-border bg-muted">
        {file === null ? null : (
          <img src={file.url} alt="" className="size-full rounded-md object-contain" />
        )}
      </div>
      <div className="flex min-w-0 flex-col items-start gap-1 text-muted-foreground tabular-nums">
        {said}
        {isLost && asset !== null ? (
          <Button size="xs" variant="outline" onClick={() => retryImage(asset)}>
            <T>Try again</T>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function FitSelect({
  fit,
  canTile = false,
  disabled,
  onChoose,
}: {
  readonly fit: DesignImageFit;
  readonly canTile?: boolean;
  readonly disabled: boolean;
  readonly onChoose: (fit: DesignImageFit) => void;
}) {
  const gt = useGT();
  return (
    <DesignSelect<DesignImageFit>
      label={gt`How the image fills its frame`}
      value={fit}
      disabled={disabled}
      choices={[
        {
          value: "cover",
          label: gt({ context: "an image covers all of its frame" })`Fill the frame`,
        },
        {
          value: "contain",
          label: gt({ context: "all of an image is seen in its frame" })`Fit inside`,
        },
        {
          value: "stretch",
          label: gt({ context: "an image takes the shape of its frame" })`Stretch`,
        },
        ...(canTile
          ? [{ value: "tile", label: gt({ context: "an image that repeats" })`Repeat` } as const]
          : []),
      ]}
      onChoose={onChoose}
    />
  );
}

function ImageSlider({
  label,
  value,
  disabled,
  onPreview,
  onCommit,
}: {
  readonly label: string;
  /** From -1 to 1. */
  readonly value: number;
  readonly disabled: boolean;
  readonly onPreview: (value: number | null) => void;
  readonly onCommit: (value: number) => void;
}) {
  const { look, keep, onKeyUp } = useLookedFor({ onPreview, onCommit }, false);
  const shown = Math.round(value * FARTHEST);
  return (
    <label className="flex h-7 items-center gap-2 text-xs">
      <span className="w-20 shrink-0 truncate text-muted-foreground">{label}</span>
      <input
        type="range"
        min={-FARTHEST}
        max={FARTHEST}
        value={shown}
        disabled={disabled}
        className="settings-slider min-w-0 flex-1"
        style={
          {
            "--settings-slider-progress": `${(shown + FARTHEST) / 2}%`,
            "--settings-slider-fill-offset": `${-value / 2}rem`,
          } as CSSProperties
        }
        onChange={(event) => look(Number(event.currentTarget.value) / FARTHEST)}
        onPointerUp={keep}
        onKeyUp={onKeyUp}
        onBlur={keep}
      />
      <output className="w-8 shrink-0 text-end tabular-nums">
        {shown > 0 ? `+${shown}` : shown}
      </output>
    </label>
  );
}
