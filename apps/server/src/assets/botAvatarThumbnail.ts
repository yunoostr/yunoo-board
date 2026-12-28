import { BOT_PICTURE_MAX_BYTES } from "@yunoo/contracts";

import { mediaFileRevision, type OpenMediaFile } from "./MediaFile.ts";
import { pngThumbnail } from "./pngThumbnail.ts";

/** Sharp on a double-density screen up to 96 px, the largest a bot's picture is drawn. */
const BOT_AVATAR_THUMBNAIL_EDGE = 192;
const MAX_KEPT = 64;
const MAX_KEPT_BYTES = 8 * 1024 * 1024;

interface Kept {
  readonly made: Promise<Buffer | null>;
  /** 0 until it is made. */
  bytes: number;
}
// By file revision, and as promises: several clients opening at once shrink a picture once.
const kept = new Map<string, Kept>();

function trim() {
  let bytes = 0;
  for (const entry of kept.values()) bytes += entry.bytes;
  for (const [revision, entry] of kept) {
    if (kept.size <= MAX_KEPT && bytes <= MAX_KEPT_BYTES) return;
    kept.delete(revision);
    bytes -= entry.bytes;
  }
}

/** The small version of a bot's picture, or null when the original has to be sent. */
export function botAvatarThumbnail(file: OpenMediaFile): Promise<Buffer | null> {
  // A person can put any file in a bot's folder.
  if (file.info.size > BigInt(BOT_PICTURE_MAX_BYTES)) return Promise.resolve(null);
  const revision = mediaFileRevision(file.info);
  const known = kept.get(revision);
  if (known !== undefined) return known.made;
  const entry: Kept = {
    bytes: 0,
    made: readWhole(file)
      .then((bytes) => pngThumbnail(bytes, BOT_AVATAR_THUMBNAIL_EDGE))
      .then((thumbnail) => {
        entry.bytes = thumbnail?.length ?? 0;
        trim();
        return thumbnail;
      })
      .catch(() => {
        // A read that failed, such as one whose request hung up, says nothing of the picture.
        kept.delete(revision);
        return null;
      }),
  };
  kept.set(revision, entry);
  trim();
  return entry.made;
}

/** Reads by position, which leaves the handle where it was for whoever sends the original. */
async function readWhole(file: OpenMediaFile): Promise<Buffer> {
  const bytes = Buffer.alloc(Number(file.info.size));
  const { bytesRead } = await file.handle.read(bytes, 0, bytes.length, 0);
  return bytes.subarray(0, bytesRead);
}
