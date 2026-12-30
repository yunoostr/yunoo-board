/** Images as `DesignShape` draws them. An export puts the files in the place of their addresses. */
import type { DesignProps } from "@yunoo/contracts";
import { type CSSProperties, useId } from "react";

import {
  borderRadius,
  type DesignImagePaint,
  fillLayer,
  insetShadow,
  shownEntries,
} from "../designPaint";
import type { DesignSize } from "../designView";
import { useImageFile } from "./imageStore";
import {
  adjustFilter,
  cropOf,
  type DesignImageFit,
  fitOf,
  imageLayout,
  showsCut,
  WHOLE_IMAGE,
} from "./imageLayout";

const px = (length: number) => `${Math.round(length * 1000) / 1000}px`;

/** An image over the whole box of what holds it, which it never goes past. */
function ImageLayer({
  asset,
  box,
  fit,
  crop = WHOLE_IMAGE,
  style,
}: {
  readonly asset: string;
  readonly box: DesignSize;
  readonly fit: DesignImageFit;
  readonly crop?: DesignSize & { readonly x: number; readonly y: number };
  readonly style: CSSProperties;
}) {
  const file = useImageFile(asset);
  // The class is the app's, so nothing of it is in a file that is exported.
  if (file === null) {
    return <div className="absolute inset-0 bg-muted-foreground/15" style={style} />;
  }
  const layout = imageLayout(file.size, box, fit, crop);
  const { whole, shown } = layout;
  const isCut = showsCut(layout, box);
  return (
    <div
      className="absolute inset-0"
      style={{
        ...style,
        backgroundImage: `url("${file.url}")`,
        backgroundPosition: `${px(whole.x)} ${px(whole.y)}`,
        backgroundSize: `${px(whole.width)} ${px(whole.height)}`,
        backgroundRepeat: fit === "tile" ? "repeat" : "no-repeat",
        ...(isCut && { clipPath: `inset(${px(shown.y)} ${px(shown.x)})` }),
      }}
    />
  );
}

/** What an image element shows, under its strokes. */
export function ImageContent({
  props,
  box,
}: {
  readonly props: DesignProps;
  readonly box: DesignSize;
}) {
  const { asset } = props;
  const filter = adjustFilter(props.adjust);
  const style = {
    borderRadius: borderRadius(props.corners),
    ...(filter !== undefined && { filter }),
  };
  return typeof asset === "string" ? (
    <ImageLayer
      asset={asset}
      box={box}
      fit={fitOf(props.fit)}
      crop={cropOf(props.crop)}
      style={style}
    />
  ) : (
    <div className="absolute inset-0 bg-muted-foreground/15" style={style} />
  );
}

/**
 * The fills of a box, one layer each, when one of them is an image: a CSS background cannot say how
 * see-through its images are. The shadows inside the box go on top of them all.
 */
export function BoxFills({
  props,
  box,
}: {
  readonly props: DesignProps;
  readonly box: DesignSize;
}) {
  const inside = insetShadow(props.effects);
  const layers = shownEntries(props.fills).map((entry) => {
    const { id, settings, opacity } = entry;
    const { kind, asset, fit } = settings;
    if (kind === "image" && typeof asset === "string") {
      const style = { borderRadius: "inherit", ...(opacity !== 1 && { opacity }) };
      return <ImageLayer key={id} asset={asset} box={box} fit={fitOf(fit)} style={style} />;
    }
    const background = fillLayer(entry, box);
    return background === null ? null : (
      <div
        key={id}
        className="absolute inset-0"
        style={{ borderRadius: "inherit", backgroundImage: background }}
      />
    );
  });
  return (
    <>
      {layers}
      {inside === undefined ? null : (
        <div className="absolute inset-0" style={{ borderRadius: "inherit", boxShadow: inside }} />
      )}
    </>
  );
}

/** An image that fills a free shape. */
export function ShapeImage({
  paint: { image, fit, opacity },
  path,
  fillRule,
  box,
}: {
  readonly paint: DesignImagePaint;
  readonly path: string;
  readonly fillRule: "evenodd" | "nonzero";
  readonly box: DesignSize;
}) {
  const id = useId();
  const file = useImageFile(image);
  if (file === null) return null;
  const { whole } = imageLayout(file.size, box, fit);
  const drawn = <image href={file.url} {...whole} preserveAspectRatio="none" />;
  const { width, height } = whole;
  if (fit === "tile") {
    return (
      <>
        <pattern id={id} patternUnits="userSpaceOnUse" width={width} height={height}>
          {drawn}
        </pattern>
        <path d={path} fillRule={fillRule} fill={`url("#${id}")`} opacity={opacity} />
      </>
    );
  }
  return (
    <>
      <clipPath id={id}>
        <path d={path} clipRule={fillRule} />
      </clipPath>
      <g clipPath={`url("#${id}")`} opacity={opacity}>
        {drawn}
      </g>
    </>
  );
}
