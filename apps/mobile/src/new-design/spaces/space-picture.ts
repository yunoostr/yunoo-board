import {
  type PictureSize,
  type Placing,
  placingIn,
  SPACE_IMAGE_EDGE,
  SPACE_IMAGE_MAX_ZOOM,
} from "@yunoo/client-runtime/space-image-placing";
import { Atom } from "effect/reactivity";

import { beginForegroundHandoff } from "../../lib/foreground-handoff";

export interface Picture extends PictureSize {
  readonly uri: string;
}

/** The image a form is to send: null takes away the one the space has, undefined leaves it. */
export const keptSpaceImageAtom = Atom.family((formId: string) =>
  Atom.make<string | null | undefined>(undefined).pipe(
    Atom.withLabel(`mobile-kept-space-image:${formId}`),
  ),
);

/** Sharp in the frame at the largest size; more would only cost memory. */
const SHORT_SIDE = SPACE_IMAGE_EDGE * SPACE_IMAGE_MAX_ZOOM;
/** A panorama longer than this is refused by some screens. */
const LONG_SIDE = 4096;

/** The size a picture is opened at, never larger than it is. */
export function openedSize({ width, height }: PictureSize): PictureSize {
  const scale = Math.min(
    1,
    SHORT_SIDE / Math.min(width, height),
    LONG_SIDE / Math.max(width, height),
  );
  const side = (length: number) => Math.max(1, Math.round(length * scale));
  return { width: side(width), height: side(height) };
}

/** The whole pixels of the picture that the frame shows. */
export function framedPixels(picture: PictureSize, placing: Placing, frame: number) {
  const { x, y, edge } = placingIn(frame).framed(picture, placing);
  const side = Math.max(1, Math.floor(edge + 1e-6));
  return {
    originX: Math.min(Math.round(x), picture.width - side),
    originY: Math.min(Math.round(y), picture.height - side),
    width: side,
    height: side,
  };
}

const loadManipulator = () => import("expo-image-manipulator");

async function deleteFile(uri: string) {
  try {
    const { File } = await import("expo-file-system");
    new File(uri).delete();
  } catch {
    // The system empties this folder itself.
  }
}

export const discardPicture = (picture: Picture) => void deleteFile(picture.uri);

/** Upright and at a size a phone draws at once: what is placed is then what is cut. */
async function openPicture(uri: string): Promise<Picture> {
  const { ImageManipulator, SaveFormat } = await loadManipulator();
  const whole = await ImageManipulator.manipulate(uri).renderAsync();
  try {
    const opened = await ImageManipulator.manipulate(whole).resize(openedSize(whole)).renderAsync();
    try {
      const saved = await opened.saveAsync({ format: SaveFormat.WEBP, compress: 0.95 });
      return { uri: saved.uri, width: opened.width, height: opened.height };
    } finally {
      opened.release();
    }
  } finally {
    whole.release();
  }
}

/** Asks for a picture of the phone. Null when the person gives up. */
export async function pickPicture(): Promise<Picture | "unavailable" | "unreadable" | null> {
  const endHandoff = beginForegroundHandoff();
  let uri: string | undefined;
  try {
    const { launchImageLibraryAsync } = await import("expo-image-picker");
    const result = await launchImageLibraryAsync({
      mediaTypes: ["images"],
      base64: false,
      quality: 1,
      shouldDownloadFromNetwork: true,
    });
    uri = result.assets?.[0]?.uri;
  } catch {
    return "unavailable";
  } finally {
    endHandoff();
  }
  if (uri === undefined) return null;
  try {
    return await openPicture(uri);
  } catch {
    return "unreadable";
  }
}

/** What the frame shows, as the data URL of a square image. */
export async function keptImage(
  picture: Picture,
  placing: Placing,
  frame: number,
): Promise<string | null> {
  const { ImageManipulator, SaveFormat } = await loadManipulator();
  const square = framedPixels(picture, placing, frame);
  const edge = Math.min(SPACE_IMAGE_EDGE, square.width);
  try {
    const cut = await ImageManipulator.manipulate(picture.uri)
      .crop(square)
      .resize({ width: edge, height: edge })
      .renderAsync();
    try {
      const saved = await cut.saveAsync({ format: SaveFormat.WEBP, compress: 0.92, base64: true });
      void deleteFile(saved.uri);
      return saved.base64 ? `data:image/webp;base64,${saved.base64}` : null;
    } finally {
      cut.release();
    }
  } catch {
    return null;
  }
}
