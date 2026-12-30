/**
 * Pictures in a PDF. A photo goes in as the very file it is. Anything else is read by the browser, so
 * its colors are those of the canvas, and goes in without loss.
 */
import { painted, svgAddress } from "../exportFile";
import type { PdfFile, PdfRef } from "./pdfFile";

/** Past this, a browser may have no memory left for the pixels of one image. */
const MOST_PIXELS = 8192 * 4096;
const JPEG_QUALITY = 0.95;

const bytesIn = (address: string) =>
  Uint8Array.from(atob(address.slice(address.indexOf(",") + 1)), (letter) => letter.charCodeAt(0));

interface JpegFrame {
  readonly width: number;
  readonly height: number;
  readonly colors: 1 | 3;
  /** Its numbers mean other colors than usual, as many phones write them. */
  readonly isProfiled: boolean;
}
/** What a PDF has to be told of a JPEG. Null for one that is packed in a way its readers may not know. */
export function jpegFrame(bytes: Uint8Array): JpegFrame | null {
  let found: Omit<JpegFrame, "isProfiled"> | null = null;
  let isProfiled = false;
  for (let at = 2; at + 4 <= bytes.length;) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at++;
      continue;
    }
    // The picture starts here, and what matters comes before.
    if (marker === 0xda) return found === null ? null : { ...found, isProfiled };
    const inside = at + 4;
    const end = at + 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
    if (marker === 0xe2 && !isProfiled) {
      // The profile says its own name, which may have a zero before each letter.
      const said = new TextDecoder("latin1").decode(bytes.subarray(inside, end));
      isProfiled = said.startsWith("ICC_PROFILE") && !said.replaceAll("\0", "").includes("sRGB");
    }
    // Colors that are not written the usual way.
    if (marker === 0xee && bytes[inside + 11] !== 1) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      const colors = bytes[inside + 5];
      if (marker > 0xc2 || bytes[inside] !== 8 || (colors !== 1 && colors !== 3)) return null;
      const [height, width] = [1, 3].map(
        (of) => (bytes[inside + of]! << 8) | bytes[inside + of + 1]!,
      );
      found = { width: width!, height: height!, colors };
    }
    at = end;
  }
  return null;
}

export function pdfImages(file: PdfFile) {
  const asJpeg = (bytes: Uint8Array<ArrayBuffer>, { width, height, colors }: JpegFrame): PdfRef =>
    file.add(
      `<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/${colors === 1 ? "DeviceGray" : "DeviceRGB"}/BitsPerComponent 8/Interpolate true/Filter/DCTDecode/Length ${bytes.length}>>stream\n`,
      bytes,
      "\nendstream",
    );

  /** Null for a picture of nothing. */
  const ofPixels = async ({ data, width, height }: ImageData): Promise<PdfRef | null> => {
    const count = width * height;
    // Each line starts with a 2: what follows is the difference with the line above, which packs well.
    const colors = new Uint8Array(height * (width * 3 + 1));
    const alphas = new Uint8Array(height * (width + 1));
    let [isSeen, isClear] = [false, false];
    const above = (at: number, part: number) =>
      at < width || data[(at - width) * 4 + 3] === 0 ? 0 : data[(at - width) * 4 + part]!;
    for (let at = 0; at < count; at++) {
      const row = Math.floor(at / width);
      const alpha = data[at * 4 + 3]!;
      if (at % width === 0) colors[row * (width * 3 + 1)] = alphas[row * (width + 1)] = 2;
      isSeen ||= alpha > 0;
      isClear ||= alpha < 255;
      alphas[at + row + 1] = alpha - (at < width ? 0 : data[(at - width) * 4 + 3]!);
      for (let part = 0; part < 3; part++) {
        const value = alpha === 0 ? 0 : data[at * 4 + part]!;
        colors[at * 3 + part + row + 1] = value - above(at, part);
      }
    }
    if (!isSeen) return null;
    const settings = (space: string, parts: number) =>
      `/Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/${space}/BitsPerComponent 8/Interpolate true/DecodeParms<</Predictor 15/Colors ${parts}/Columns ${width}>>`;
    const mask = isClear ? await file.stream(settings("DeviceGray", 1), alphas) : null;
    return file.stream(
      `${settings("DeviceRGB", 3)}${mask === null ? "" : `/SMask ${mask}`}`,
      colors,
    );
  };

  const read = async (image: Element, adjusted: Element | null): Promise<PdfRef | null> => {
    const address = image.getAttribute("href")!;
    const [width, height] = ["width", "height"].map((side) => Number(image.getAttribute(side)));
    const size = { width: width!, height: height! };
    const isPhoto = address.startsWith("data:image/jpeg");
    if (isPhoto && adjusted === null) {
      const bytes = bytesIn(address);
      const frame = jpegFrame(bytes);
      if (frame !== null && !frame.isProfiled && frame.width === width && frame.height === height) {
        return asJpeg(bytes, frame);
      }
    }
    const shrink = Math.min(1, Math.sqrt(MOST_PIXELS / (size.width * size.height)));
    const pixels = {
      width: Math.max(1, Math.floor(size.width * shrink)),
      height: Math.max(1, Math.floor(size.height * shrink)),
    };
    const shown = adjusted === null ? address : adjustedAddress(image, adjusted, size, pixels);
    return painted(shown, pixels, null, async (canvas, context) => {
      if (!isPhoto) return ofPixels(context.getImageData(0, 0, pixels.width, pixels.height));
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY),
      );
      const bytes = blob === null ? null : new Uint8Array(await blob.arrayBuffer());
      const frame = bytes === null ? null : jpegFrame(bytes);
      // Written in usual colors, whatever the profile is called. A browser that writes something else
      // gives its pixels.
      return bytes === null || frame === null
        ? ofPixels(context.getImageData(0, 0, pixels.width, pixels.height))
        : asJpeg(bytes, frame);
    });
  };
  const made = new Map<string, Promise<PdfRef | null>>();
  return {
    ofPixels,
    /** An `image` of the drawing, once for each way its colors are adjusted. */
    ofImage: (image: Element, adjusted: Element | null): Promise<PdfRef | null> => {
      const key = `${image.id} ${adjusted === null ? "" : adjusted.innerHTML}`;
      const known = made.get(key) ?? read(image, adjusted);
      made.set(key, known);
      return known;
    },
  };
}

/** The image alone at its own size, through the filter that changes its colors. */
function adjustedAddress(
  image: Element,
  adjusted: Element,
  size: { width: number; height: number },
  pixels: { width: number; height: number },
): string {
  const alone = image.ownerDocument.implementation.createDocument(image.namespaceURI, "svg");
  const root = alone.documentElement;
  root.setAttribute("width", String(pixels.width));
  root.setAttribute("height", String(pixels.height));
  root.setAttribute("viewBox", `0 0 ${size.width} ${size.height}`);
  root.setAttribute("preserveAspectRatio", "none");
  const filter = alone.importNode(adjusted, true);
  // To the edge and not past it, where there is nothing.
  for (const [name, value] of Object.entries({ x: "0", y: "0", width: "1", height: "1" })) {
    filter.setAttribute(name, value);
  }
  const shown = alone.importNode(image, true);
  shown.setAttribute("filter", `url(#${filter.id})`);
  root.append(filter, shown);
  return svgAddress(new XMLSerializer().serializeToString(alone));
}
