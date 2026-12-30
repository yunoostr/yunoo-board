/** Images in an exported SVG: each file once, wherever it is seen. */
import type { DesignProps } from "@yunoo/contracts";
import { boxEdge } from "@yunoo/shared/designShapes";

import { borderRadius, type DesignImagePaint } from "../designPaint";
import type { DesignRect, DesignSize } from "../designView";
import type { DesignImageFile } from "./imageFiles";
import {
  adjustOf,
  cropOf,
  type DesignImageFit,
  fitOf,
  imageLayout,
  showsCut,
  WHOLE_IMAGE,
} from "./imageLayout";

export interface ExportedImage {
  /** The file itself, as a `data:` address. */
  readonly data: string;
  readonly size: DesignSize;
}

const readData = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(reader.error ?? new Error("Not read")));
    reader.readAsDataURL(blob);
  });
export const imageData = ({ blob }: DesignImageFile) => readData(blob);

/** For other apps, some of which show a photo as the camera held it and not as its file asks. */
export async function uprightData(file: DesignImageFile): Promise<string> {
  const { url, blob, size, isTurned } = file;
  if (!isTurned) return readData(blob);
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  Object.assign(canvas, size);
  canvas.getContext("2d")?.drawImage(image, 0, 0, size.width, size.height);
  const turned = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.95),
  );
  Object.assign(canvas, { width: 0, height: 0 });
  // Past what this browser can turn, the file as it is.
  return readData(turned ?? blob);
}

type Make = (
  tag: string,
  attributes: Record<string, string | number | undefined>,
  held?: ReadonlyArray<Node>,
) => Element;

const tidy = (value: number) => Math.round(value * 1000) / 1000 + 0;
const rectPath = ({ x, y, width, height }: DesignRect) =>
  `M${tidy(x)},${tidy(y)}h${tidy(width)}v${tidy(height)}h${tidy(-width)}Z`;

/** `files` are the images by name. What is not among them is not drawn. */
export function svgImages(
  make: Make,
  newId: (kind: string) => string,
  files: ReadonlyMap<string, ExportedImage>,
) {
  const ids = new Map<string, string>();
  const placed = (asset: string, box: DesignSize, fit: DesignImageFit, crop = WHOLE_IMAGE) => {
    const file = files.get(asset);
    if (file === undefined) return null;
    const id = ids.get(asset) ?? newId("image");
    ids.set(asset, id);
    const layout = imageLayout(file.size, box, fit, crop);
    const { x, y, width, height } = layout.whole;
    // More digits than a length has: an error here is as many times larger as the image is.
    const scales = [width / file.size.width, height / file.size.height].map(
      (scale) => Math.round(scale * 1e8) / 1e8,
    );
    const use = make("use", {
      href: `#${id}`,
      transform: `translate(${tidy(x)} ${tidy(y)}) scale(${scales.join(" ")})`,
    });
    return { layout, use };
  };
  const clipped = (
    path: Record<string, string | undefined>,
    held: ReadonlyArray<Node>,
    opacity?: number,
  ): ReadonlyArray<Node> => {
    const id = newId("clip");
    return [
      make("clipPath", { id }, [make("path", path)]),
      make("g", { "clip-path": `url(#${id})`, opacity }, held),
    ];
  };
  const filtered = (steps: ReadonlyArray<Node>, held: Node): ReadonlyArray<Node> => {
    if (steps.length === 0) return [held];
    const id = newId("filter");
    return [
      make("filter", { id, "color-interpolation-filters": "sRGB" }, steps),
      make("g", { filter: `url(#${id})` }, [held]),
    ];
  };

  /** What an image element shows. */
  const content = (props: DesignProps, box: DesignSize): ReadonlyArray<Node> => {
    const { asset } = props;
    const image =
      typeof asset === "string" ? placed(asset, box, fitOf(props.fit), cropOf(props.crop)) : null;
    if (image === null) return [];
    const { layout, use } = image;
    const { brightness, contrast, saturation } = adjustOf(props.adjust);
    const linear = (slope: number, intercept: number) =>
      make(
        "feComponentTransfer",
        {},
        ["feFuncR", "feFuncG", "feFuncB"].map((each) =>
          make(each, { type: "linear", slope, intercept }),
        ),
      );
    // As CSS works out the same three, in the same order.
    const steps = [
      ...(brightness === 0 ? [] : [linear(1 + brightness, 0)]),
      ...(contrast === 0 ? [] : [linear(1 + contrast, -contrast / 2)]),
      ...(saturation === 0
        ? []
        : [make("feColorMatrix", { type: "saturate", values: 1 + saturation })]),
    ];
    const looks = filtered(steps, use);
    const { whole, shown } = layout;
    const cut = showsCut(layout, box) ? clipped({ d: rectPath(shown) }, looks) : looks;
    const isWhole =
      whole.width <= box.width + 0.001 &&
      whole.height <= box.height + 0.001 &&
      borderRadius(props.corners) === undefined;
    return isWhole ? cut : clipped({ d: boxEdge("image", box, props.corners) }, cut);
  };

  /** An image as a fill of the shape that `path` says. */
  const fill = (
    { image, fit, opacity }: DesignImagePaint,
    box: DesignSize,
    path: { readonly d: string; readonly "fill-rule"?: string | undefined },
  ): ReadonlyArray<Node> => {
    const found = placed(image, box, fit);
    if (found === null) return [];
    const { layout, use } = found;
    const seen = opacity === 1 ? undefined : opacity;
    if (fit === "tile") {
      const id = newId("pattern");
      const { width, height } = layout.whole;
      return [
        make("pattern", { id, patternUnits: "userSpaceOnUse", width, height }, [use]),
        make("path", { ...path, fill: `url(#${id})`, opacity: seen }),
      ];
    }
    return clipped({ d: path.d, "clip-rule": path["fill-rule"] }, [use], seen);
  };

  /** The files themselves, for the top of the drawing. */
  const definitions = (): ReadonlyArray<Node> =>
    ids.size === 0
      ? []
      : [
          make(
            "defs",
            {},
            [...ids].map(([asset, id]) => {
              const { data, size } = files.get(asset)!;
              return make("image", { id, ...size, href: data });
            }),
          ),
        ];
  return { content, fill, definitions };
}
