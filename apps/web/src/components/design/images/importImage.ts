/** Brings a file of this device into a design. */
import { resolveAssetUrl } from "@yunoo/client-runtime/state/assets";
import { attachmentUploadError } from "@yunoo/client-runtime/state/attachment-uploads";
import { runAttachmentUploadCycle } from "@yunoo/client-runtime/state/attachments";
import {
  type AtomCommandResult,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  DESIGN_IMAGE_LIMITS,
  type DesignAddAssetInput,
  type DesignAsset,
  type DesignAssetProblem,
  DesignError,
} from "@yunoo/contracts";
import { readDesignImage } from "@yunoo/shared/designImage";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { attachmentEnvironment } from "~/state/attachments";
import { designEnvironment } from "~/state/design";
import { readPreparedConnection } from "~/state/session";

import type { DesignSize } from "../designView";
import type { DesignImageSource } from "./imageFiles";
import { keepImage } from "./imageStore";

/** For a file chooser only: what a file holds is what counts. */
export const IMAGE_TYPES = "image/png,image/jpeg,image/webp,image/gif";
/** Where an SVG can be taken too, for its shapes. */
export const DRAWING_TYPES = `${IMAGE_TYPES},image/svg+xml`;

/** Null when nobody said what is wrong, as when the connection is lost. */
export type ImportProblem = DesignAssetProblem | null;
export interface ImportedImage {
  readonly asset: string;
  readonly size: DesignSize;
  readonly wasAnimated: boolean;
}

const isDesignError = Schema.is(DesignError);
const answered = <E>(
  result: AtomCommandResult<DesignAsset, E>,
): Result.Result<DesignAsset, ImportProblem> => {
  if (result._tag === "Success") return Result.succeed(result.value);
  const error = squashAtomCommandFailure(result);
  return Result.fail(isDesignError(error) ? (error.problem ?? null) : null);
};
const addAsset = async (
  { environmentId, target }: DesignImageSource,
  from: DesignAddAssetInput["from"],
) =>
  answered(
    await runAtomCommand(
      appAtomRegistry,
      designEnvironment.addAsset,
      { environmentId, input: { target, use: "image", from } },
      { reportFailure: false },
    ),
  );

/** Whether this browser can draw it, which its headers do not say. */
async function isDrawable(blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return true;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function send(url: string, body: Blob, signal: AbortSignal) {
  const headers = { "Content-Type": body.type };
  const { ok } = await fetch(url, { method: "POST", body, headers, signal });
  if (!ok) throw new Error("The upload was refused");
}
async function upload({ environmentId }: DesignImageSource, blob: Blob) {
  const sent = await Effect.runPromise(
    runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId,
      // As a file: the images of a message have a lower limit.
      upload: { type: "file", name: "image", mimeType: blob.type, sizeBytes: blob.size },
      resolveUploadUrl: (relativeUrl) => {
        const connection = readPreparedConnection(environmentId);
        return connection === null ? null : resolveAssetUrl(connection.httpBaseUrl, relativeUrl);
      },
      transport: (url) =>
        Effect.tryPromise({
          try: (signal) => send(url, blob, signal),
          catch: attachmentUploadError,
        }),
    }),
  );
  return sent.status === "uploaded" ? sent.attachmentId : null;
}

/** Reads the file here first, to say at once what is wrong, and sends only what draws the picture. */
export async function importImage(
  source: DesignImageSource,
  file: Blob,
): Promise<Result.Result<ImportedImage, ImportProblem>> {
  if (file.size > DESIGN_IMAGE_LIMITS.bytes) return Result.fail("too-large");
  const content = await file.arrayBuffer().catch(() => null);
  // Deleted or moved since it was chosen.
  if (content === null) return Result.fail("gone");
  const read = readDesignImage(new Uint8Array(content));
  if (Result.isFailure(read)) return Result.fail(read.failure);
  const { mimeType, width, height, wasAnimated } = read.success;
  const bytes = new Uint8Array(read.success.bytes);
  const blob = new Blob([bytes], { type: mimeType });
  if (!(await isDrawable(blob))) return Result.fail("damaged");
  const attachmentId = await upload(source, blob);
  if (attachmentId === null) return Result.fail(null);
  const added = await addAsset(source, { type: "upload", attachmentId });
  if (Result.isFailure(added)) return Result.fail(added.failure);
  const { asset } = added.success;
  // It is here already: nothing to fetch, and nothing that blinks.
  keepImage(asset, bytes);
  return Result.succeed({ asset, size: { width, height }, wasAnimated });
}

/** An image or a font that a copy names, from the design it was copied in. */
export async function bringImage(
  source: DesignImageSource,
  from: DesignImageSource,
  asset: string,
): Promise<boolean> {
  if (from.environmentId !== source.environmentId) return false;
  const { target } = from;
  return Result.isSuccess(await addAsset(source, { type: "design", target, asset }));
}
