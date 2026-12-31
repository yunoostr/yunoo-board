import { useAtomValue } from "@effect/atom-react";
import { fileAttachmentTooLargeMessage } from "@yunoo/client-runtime/state/attachments";
import {
  type EnvironmentId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { FileIcon, XIcon } from "~/icons";
import { useEffect, useState } from "react";

import {
  classifyComposerAttachmentFile,
  composerFileAttachmentMimeType,
  fileAttachmentStagingLimit,
  normalizeComposerImageFileMimeType,
} from "~/components/chat/composerAttachmentFiles";
import { serializeComposerImages } from "~/components/chat/composerImagePersistence";
import { Button, InlineButton } from "~/components/ui/button";
import {
  type ComposerFileAttachment,
  composerFileNeedsReattach,
  type ComposerImageAttachment,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useAttachmentUploadProgress } from "~/hooks/useAttachmentUploadProgress";
import { useStableCallback } from "~/hooks/useStableCallback";
import {
  releaseDraftAttachments,
  retryAttachmentUpload,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "~/lib/attachmentUploadQueue";
import { attachmentUploadFailureText } from "~/lib/attachmentUploadState";
import { MAX_COMPRESSIBLE_SOURCE_BYTES, prepareImageForAttachment } from "~/lib/imageCompression";
import { randomUUID } from "~/lib/utils";
import {
  countQuestionAttachments,
  holdQuestionAttachmentPreparation,
  useQuestionAttachmentPreparation,
} from "~/questionAttachments";
import { environmentServerConfigsAtom } from "~/state/server";

const NOTHING: ReadonlyArray<never> = [];

type AnswerFile = ComposerImageAttachment | ComposerFileAttachment;

/** Adds an image to the draft of an answer, made smaller if it has to; what kept it out otherwise. */
async function attachImage(draft: DraftId, file: File) {
  // Holds the answer back while the image is made smaller, unless a choice takes its place.
  const held = holdQuestionAttachmentPreparation(draft);
  try {
    const result = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES).catch(
      () => ({ ok: false, reason: "unreadable" }) as const,
    );
    if (!held.owns()) return null;
    if (!result.ok) return result.reason;
    const image: ComposerImageAttachment = {
      type: "image",
      id: randomUUID(),
      name: result.file.name || "image",
      mimeType: result.file.type,
      sizeBytes: result.file.size,
      previewUrl: URL.createObjectURL(result.file),
      file: result.file,
    };
    const store = useComposerDraftStore.getState();
    if (!store.addImages(draft, [image]).includes(image.id)) {
      URL.revokeObjectURL(image.previewUrl);
      return null;
    }
    // Kept for a reload, as the message field does with its own.
    void serializeComposerImages([image], []).then((saved) =>
      store.appendPersistedAttachments(draft, [image], saved),
    );
    return null;
  } finally {
    held.release();
  }
}

/** The files of the question shown, in the draft of their own that every client keeps for it. */
export function useAnswerFiles(input: {
  readonly environmentId: EnvironmentId;
  /** The draft of the question shown; null when it takes no file. */
  readonly target: DraftId | null;
  /** The drafts of all the questions, whose files leave together. */
  readonly targets: ReadonlyArray<DraftId>;
}) {
  const { environmentId, target, targets } = input;
  const gt = useGT();
  const m = useMessages();
  const config = useAtomValue(environmentServerConfigsAtom, (configs) =>
    configs.get(environmentId),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const images = useComposerDraftStore((state) =>
    target === null ? NOTHING : (state.draftsByThreadKey[target]?.images ?? NOTHING),
  );
  const files = useComposerDraftStore((state) =>
    target === null ? NOTHING : (state.draftsByThreadKey[target]?.files ?? NOTHING),
  );
  const preparing = useQuestionAttachmentPreparation((state) =>
    target === null ? 0 : (state.counts[target] ?? 0),
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- uploads run outside React; one starts for each file the draft holds, a reloaded one too
  useEffect(() => {
    if (target === null) return;
    for (const image of [...images, ...files]) {
      if (image.type === "file" && composerFileNeedsReattach(image)) continue;
      startAttachmentUpload({ environmentId, image, draftTarget: target });
    }
  }, [environmentId, files, images, target]);

  const addImage = async (draft: DraftId, file: File) => {
    const refused = await attachImage(draft, file);
    if (refused === null) return;
    setProblem(
      refused === "unreadable"
        ? gt`'${{ name: file.name }}' could not be read as an image.`
        : gt`'${{ name: file.name }}' is too large to attach, even after compression.`,
    );
  };

  const add = useStableCallback((picked: ReadonlyArray<File>) => {
    if (target === null || picked.length === 0) return;
    setProblem(null);
    const limit = fileAttachmentStagingLimit({
      attachmentUploadsCapabilityKnown: config !== undefined,
      supportsAttachmentUploads: config !== undefined,
      maxFileAttachmentBytes:
        config?.environment.capabilities.fileAttachments?.maxUploadBytes ?? null,
    });
    for (const file of picked) {
      const name = file.name || "file";
      if (countQuestionAttachments(targets) >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
        setProblem(
          gt`You can attach up to ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files per message.`,
        );
        return;
      }
      const kind = classifyComposerAttachmentFile(file);
      if (file.size === 0) {
        setProblem(gt`'${{ name }}' is empty or could not be read.`);
      } else if (kind === "unsupported-image") {
        setProblem(
          gt`'${{ name }}' is not a supported image type. Attach GIF, HEIC, HEIF, JPEG, PNG, or WebP images.`,
        );
      } else if (kind === "image") {
        if (file.size > MAX_COMPRESSIBLE_SOURCE_BYTES) {
          setProblem(gt`'${{ name }}' is too large to attach, even after compression.`);
        } else {
          void addImage(target, normalizeComposerImageFileMimeType(file));
        }
      } else if (limit === null) {
        setProblem(gt`This server does not support file attachments.`);
      } else if (file.size > limit) {
        setProblem(fileAttachmentTooLargeMessage(name, limit, m));
      } else {
        useComposerDraftStore.getState().addFiles(
          target,
          [
            {
              type: "file",
              id: randomUUID(),
              name,
              mimeType: composerFileAttachmentMimeType(file),
              sizeBytes: file.size,
              file,
            },
          ],
          { appendReference: false },
        );
      }
    }
  });
  const remove = (file: AnswerFile) => {
    if (target === null) return;
    setProblem(null);
    releaseDraftAttachments([file]);
    const store = useComposerDraftStore.getState();
    if (file.type === "image") store.removeImage(target, file.id);
    else store.removeFile(target, file.id);
  };
  const retry = (file: AnswerFile) => {
    if (target !== null) retryAttachmentUpload({ environmentId, image: file, draftTarget: target });
  };
  return { list: [...images, ...files], preparing, problem, add, remove, retry };
}

/** The files that will leave with the answer, one chip each. */
export function AnswerFileList({
  files,
  disabled,
}: {
  readonly files: ReturnType<typeof useAnswerFiles>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  if (files.list.length === 0 && files.preparing === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={gt`Files of your answer`}>
      {files.list.map((file) => (
        <AnswerFileChip
          key={file.id}
          file={file}
          disabled={disabled}
          onRemove={() => files.remove(file)}
          onRetry={() => files.retry(file)}
        />
      ))}
      {files.preparing > 0 ? (
        <li className="flex h-7 items-center text-xs text-nd-text-faint">{gt`Preparing…`}</li>
      ) : null}
    </ul>
  );
}

function AnswerFileChip(props: {
  readonly file: AnswerFile;
  readonly disabled: boolean;
  readonly onRemove: () => void;
  readonly onRetry: () => void;
}) {
  const { file } = props;
  const gt = useGT();
  const m = useMessages();
  const upload = useAttachmentUploadStore((state) => state.uploadsByImageId[file.id]);
  const progress = useAttachmentUploadProgress(file.id, upload);
  const lost = file.type === "file" && composerFileNeedsReattach(file);
  const failure = lost
    ? gt`Attach it again`
    : upload?.status === "failed"
      ? attachmentUploadFailureText(upload, m)
      : null;
  return (
    <li className="flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-nd-control border border-nd-line ps-1.5 pe-0.5 text-xs">
      {file.type === "image" ? (
        <img src={file.previewUrl} alt="" className="size-4.5 shrink-0 rounded-sm object-cover" />
      ) : (
        <FileIcon aria-hidden className="size-3.5 shrink-0 text-nd-text-muted" />
      )}
      <bdi className="max-w-48 truncate">{file.name}</bdi>
      {progress === null ? null : (
        <span className="text-nd-text-faint tabular-nums">{progress}</span>
      )}
      {failure === null ? null : <span className="text-nd-removed wrap-anywhere">{failure}</span>}
      {upload?.status === "failed" && !lost ? (
        <InlineButton onClick={props.onRetry} disabled={props.disabled}>{gt`Retry`}</InlineButton>
      ) : null}
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Remove ${{ name: file.name }}`}
        disabled={props.disabled}
        onClick={props.onRemove}
      >
        <XIcon aria-hidden />
      </Button>
    </li>
  );
}
