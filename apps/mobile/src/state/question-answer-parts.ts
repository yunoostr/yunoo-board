import { useAtomValue } from "@effect/atom-react";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import { type AnswerDrafts, typedTexts } from "@yunoo/client-runtime/state/questionAnswer";
import {
  onThreadRequestsResolved,
  pruneResolvedUserInputDrafts,
  resolvedQuestionDraftKeys,
  seedUserInputDraftAnswers,
  type ThreadUserInputQuestion,
  userInputDraftKey,
} from "@yunoo/client-runtime/state/thread-requests";
import type {
  EnvironmentId,
  RuntimeRequestId,
  ServerConfig,
  ThreadId,
  UserInputAttachments,
} from "@yunoo/contracts";

import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import {
  composerAttachmentsStillUploading,
  composerAttachmentUploadBlockReason,
  composerAttachmentUploadsAtom,
} from "./composer-attachment-uploads";
import { useServerConfigs } from "./entities";
import {
  dismissedHere,
  endAnswer,
  isWaitedQuestion,
  keepUnsentText,
  pruneAnswerDrafts,
  questionAnswersAtom,
  readAnswerSend,
  readQuestionAnswers,
  whenQuestionAnswersLoaded,
} from "./question-answers";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
  questionAttachmentPreparationAtom,
} from "./question-attachments";
import {
  appendUnsentQuestionAttachments,
  resolveQuestionImagePreparations,
} from "./question-attachment-preparation";
import {
  clearComposerDraft,
  composerDraftsAtom,
  composerDraftsLoadedAtom,
  getComposerDraftSnapshot,
  questionAttachmentDraftsAtom,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";

/** A question, and the thread that asks it. */
export interface AskedQuestion {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: RuntimeRequestId;
  readonly questions: ReadonlyArray<ThreadUserInputQuestion>;
}

const filesKey = ({ environmentId, threadId, requestId }: AskedQuestion, questionId: string) =>
  questionAttachmentDraftKey(environmentId, threadId, requestId, questionId);

/** What was typed, picked and attached for a question, with the suggested answers not edited yet. */
function draftsOf(
  asked: AskedQuestion,
  values: {
    readonly drafts: Readonly<Record<string, AnswerDrafts>>;
    readonly attachments: ReturnType<typeof readFiles>;
    readonly preparing: Readonly<Record<string, number>>;
    readonly uploads: ReturnType<typeof readUploads>;
    readonly serverConfig: ServerConfig | undefined;
  },
): Record<string, PendingUserInputDraftAnswer> {
  const { environmentId, threadId, requestId, questions } = asked;
  const { serverConfig } = values;
  const answers = seedUserInputDraftAnswers<PendingUserInputDraftAnswer>(questions, {
    ...values.drafts[userInputDraftKey(environmentId, threadId, requestId)],
  });
  return Object.fromEntries(
    questions.map((question) => {
      const key = filesKey(asked, question.id);
      const attachments = values.attachments[key]?.attachments ?? [];
      const uploadInput = {
        environmentId,
        attachments,
        serverConfig: serverConfig ?? null,
        states: values.uploads,
      };
      return [
        question.id,
        {
          ...answers[question.id],
          attachmentCount: attachments.length,
          attachmentsBlocked:
            (attachments.length > 0 && serverConfig === undefined) ||
            (values.preparing[key] ?? 0) > 0 ||
            composerAttachmentsStillUploading(uploadInput) ||
            composerAttachmentUploadBlockReason({ ...uploadInput, connected: true }) !== null,
        },
      ];
    }),
  );
}

const readFiles = () => appAtomRegistry.get(composerDraftsAtom);
const readUploads = () => appAtomRegistry.get(composerAttachmentUploadsAtom);

/** An open question's answer as it stands; every place that shows the question has the same. */
export function useAnswerDrafts(asked: AskedQuestion | null) {
  const { drafts } = useAtomValue(questionAnswersAtom);
  const attachments = useAtomValue(
    questionAttachmentDraftsAtom(
      asked === null ? "" : questionAttachmentDraftPrefix(asked.environmentId, asked.threadId),
    ),
  );
  const preparing = useAtomValue(questionAttachmentPreparationAtom);
  const uploads = useAtomValue(composerAttachmentUploadsAtom);
  const configs = useServerConfigs();
  if (asked === null) return { drafts: {}, answers: null, serverConfig: undefined };
  const serverConfig = configs.get(asked.environmentId);
  const current = draftsOf(asked, { drafts, attachments, preparing, uploads, serverConfig });
  const answers = buildPendingUserInputAnswers(asked.questions, current);
  return { drafts: current, answers, serverConfig };
}

/** The same, as it is now: a tap on an option sends it before the next render has it. */
export const readAnswerDrafts = (asked: AskedQuestion, serverConfig: ServerConfig | undefined) =>
  draftsOf(asked, {
    drafts: readQuestionAnswers().drafts,
    attachments: appAtomRegistry.get(
      questionAttachmentDraftsAtom(
        questionAttachmentDraftPrefix(asked.environmentId, asked.threadId),
      ),
    ),
    preparing: appAtomRegistry.get(questionAttachmentPreparationAtom),
    uploads: readUploads(),
    serverConfig,
  });

/** The files that leave with an answer; `ready` is false while one is prepared or sent up. */
export function readAnswerFiles(
  asked: AskedQuestion,
):
  | { readonly ready: true; readonly attachmentsByQuestionId?: UserInputAttachments }
  | { readonly ready: false; readonly preparing: boolean } {
  const files: Record<string, UserInputAttachments[string]> = {};
  for (const { id } of asked.questions) {
    const key = filesKey(asked, id);
    if ((appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0) {
      return { ready: false, preparing: true };
    }
    const attachments = readFiles()[key]?.attachments ?? [];
    if (attachments.length === 0) continue;
    const uploaded = attachments.flatMap((attachment) =>
      attachment.uploadedAttachmentId !== undefined &&
      attachment.uploadEnvironmentId === asked.environmentId
        ? [
            {
              type: attachment.type,
              id: attachment.uploadedAttachmentId,
              name: attachment.name,
              mimeType: attachment.mimeType,
              sizeBytes: attachment.sizeBytes,
            },
          ]
        : [],
    );
    if (uploaded.length < attachments.length) return { ready: false, preparing: false };
    files[id] = uploaded;
  }
  return Object.keys(files).length === 0
    ? { ready: true }
    : { ready: true, attachmentsByQuestionId: files };
}

/** Drops the files of a question, and those still being prepared for it. */
export function clearAnswerFiles(asked: Omit<AskedQuestion, "questions">, ids: Iterable<string>) {
  const counts = { ...appAtomRegistry.get(questionAttachmentPreparationAtom) };
  for (const id of ids) {
    const key = questionAttachmentDraftKey(
      asked.environmentId,
      asked.threadId,
      asked.requestId,
      id,
    );
    dropFiles(key, null, counts);
  }
  appAtomRegistry.set(questionAttachmentPreparationAtom, counts);
}

/** What is still being prepared goes to `threadKey`, or nowhere for null. */
function dropFiles(key: string, threadKey: string | null, counts: Record<string, number>) {
  resolveQuestionImagePreparations(key, threadKey);
  if (readFiles()[key] !== undefined) clearComposerDraft(key);
  delete counts[key];
}

/** Drops what a thread's questions hold, for every request outside those given. */
export function pruneAnswers(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  pendingRequestIds: ReadonlyArray<RuntimeRequestId>,
  unansweredRequestIds: ReadonlyArray<RuntimeRequestId> = [],
): void {
  pruneAnswerDrafts((state) =>
    pruneResolvedUserInputDrafts(state, environmentId, threadId, pendingRequestIds),
  );
  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const counts = { ...appAtomRegistry.get(questionAttachmentPreparationAtom) };
  const before = Object.keys(counts).length;
  // A conversation that waits keeps the files that did not leave on the question's line.
  const waited = Object.entries(readQuestionAnswers().waited).flatMap(([key, { requestId }]) =>
    key === userInputDraftKey(environmentId, threadId, requestId) ? [requestId] : [],
  );
  const resolved = resolvedQuestionDraftKeys(
    new Set([...Object.keys(readFiles()), ...Object.keys(counts)]),
    prefix,
    [...pendingRequestIds, ...waited],
  );
  const discard = new Set(resolvedQuestionDraftKeys(resolved, prefix, unansweredRequestIds));
  const threadKey = scopedThreadKey(environmentId, threadId);
  for (const key of resolved) dropFiles(key, discard.has(key) ? null : threadKey, counts);
  if (Object.keys(counts).length < before) {
    appAtomRegistry.set(questionAttachmentPreparationAtom, counts);
  }
}

/**
 * Stop cancels an open question and a provider timeout expires it; neither sent what was begun, so
 * its texts and files move to the thread's own draft before pruning.
 */
function returnAnswersToThreadDraft(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  unansweredRequestIds: ReadonlyArray<RuntimeRequestId>,
): void {
  if (unansweredRequestIds.length === 0) return;
  const threadKey = scopedThreadKey(environmentId, threadId);
  const { drafts } = readQuestionAnswers();
  const texts = unansweredRequestIds.flatMap((requestId) =>
    Object.values(typedTexts(drafts[userInputDraftKey(environmentId, threadId, requestId)])).flat(),
  );
  if (texts.length > 0) {
    const written = getComposerDraftSnapshot(threadKey).text.trimEnd();
    setComposerDraftText(threadKey, [...(written === "" ? [] : [written]), ...texts].join("\n\n"));
  }
  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const files = Object.entries(readFiles()).filter(([key]) => key.startsWith(prefix));
  const others = new Set(
    resolvedQuestionDraftKeys(
      files.map(([key]) => key),
      prefix,
      unansweredRequestIds,
    ),
  );
  appendUnsentQuestionAttachments(
    threadKey,
    files.flatMap(([key, draft]) => (others.has(key) ? [] : draft.attachments)),
  );
}

/**
 * Another device answered first: what was typed here stays within reach. An answer that left from
 * here takes care of its own text.
 */
function keepTextsAnsweredElsewhere(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  openRequestIds: ReadonlyArray<RuntimeRequestId>,
): void {
  const { drafts } = readQuestionAnswers();
  const open = pruneResolvedUserInputDrafts(drafts, environmentId, threadId, openRequestIds);
  for (const [key, draft] of Object.entries(drafts)) {
    const status = readAnswerSend(key)?.status;
    if (key in open || status === "sending" || status === "closed") continue;
    keepUnsentText(key, typedTexts(draft));
  }
}

/**
 * Runs once the answers and the message fields of the last launch are read, at once when they are:
 * a text given back sooner would take the place of the one its field still had to read. When the
 * fields cannot be read, the answers stay in their own file for the next launch.
 */
const whenDraftsLoaded = (run: () => void) =>
  whenQuestionAnswersLoaded(() => {
    if (appAtomRegistry.get(composerDraftsLoadedAtom)) return run();
    void waitForComposerDraftsLoaded().then(run, () => undefined);
  });

// Resolution can come from anywhere: another device, an interrupt, the turn
// ending, or a reload over drafts for requests that resolved meanwhile.
onThreadRequestsResolved((event) =>
  whenDraftsLoaded(() => {
    const { environmentId, threadId, pendingRequestIds } = event;
    const keyOf = (requestId: string) => userInputDraftKey(environmentId, threadId, requestId);
    // Begun in a conversation that waits for this one, it stays there.
    const returned = [
      ...event.unansweredRequestIds,
      ...event.dismissedRequestIds.filter((requestId) => !dismissedHere.has(keyOf(requestId))),
    ].filter((requestId) => !isWaitedQuestion(keyOf(requestId)));
    returnAnswersToThreadDraft(environmentId, threadId, returned);
    // An answer still on its way has nothing left to keep: the message field has its text.
    for (const key of returned.map(keyOf)) {
      if (readAnswerSend(key)?.status === "sending") {
        endAnswer(key, { status: "closed", here: false });
      }
    }
    keepTextsAnsweredElsewhere(environmentId, threadId, [...pendingRequestIds, ...returned]);
    pruneAnswers(environmentId, threadId, pendingRequestIds, returned);
  }),
);
