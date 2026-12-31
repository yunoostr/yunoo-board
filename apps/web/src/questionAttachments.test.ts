import {
  makeThreadRequestsResolvedAnnouncer,
  userInputDraftKey,
} from "@yunoo/client-runtime/state/thread-requests";
import { ApprovalRequestId, EnvironmentId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import { threadContextRecord } from "@yunoo/shared/composerContextReferences";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { useComposerDraftStore } from "./composerDraftStore";
import { formatInlineContextReference } from "./lib/composerContextReferences";
import { threadContextReference } from "./lib/composerContextRecords";
import {
  questionAttachmentDraftId,
  changeQuestionAttachmentPreparation,
  clearQuestionAttachmentDraft,
  holdQuestionAttachmentPreparation,
  setQuestionAttachmentsAside,
  useQuestionAttachmentPreparation,
} from "./questionAttachments";
import {
  dismissedHere,
  placeQuestion,
  usePendingUserInputAnswers,
  useUnsentAnswerText,
  useWaitedQuestions,
} from "./questionAnswers";

const release = vi.hoisted(() => vi.fn());
vi.mock("./lib/attachmentUploadQueue", () => ({ releaseDraftAttachments: release }));
const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");
const requestId = ApprovalRequestId.make("request-1");
beforeEach(() => {
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  useQuestionAttachmentPreparation.setState({ counts: {} });
  usePendingUserInputAnswers.setState({}, true);
  useUnsentAnswerText.setState({}, true);
  useWaitedQuestions.setState({}, true);
  dismissedHere.clear();
  release.mockClear();
});
it("keeps question files separate from the normal draft and other questions", () => {
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  const store = useComposerDraftStore.getState();
  const first = questionAttachmentDraftId(environmentId, threadId, requestId, "first");
  const second = questionAttachmentDraftId(environmentId, threadId, requestId, "second");
  store.setPrompt({ environmentId, threadId }, "Unsent prompt");
  const image = {
    type: "image" as const,
    id: "image-1",
    name: "image.png",
    mimeType: "image/png",
    sizeBytes: 5,
    previewUrl: "blob:question-image",
    file: new File(["image"], "image.png", { type: "image/png" }),
  };
  store.addImages(first, [image]);
  store.addFiles(second, [
    {
      type: "file",
      id: "file-1",
      name: "spec.txt",
      mimeType: "text/plain",
      sizeBytes: 4,
      file: new File(["spec"], "spec.txt", { type: "text/plain" }),
    },
  ]);
  changeQuestionAttachmentPreparation(first, 1);
  expect(store.getComposerDraft(first)?.images).toHaveLength(1);
  expect(store.getComposerDraft(second)?.files).toHaveLength(1);
  clearQuestionAttachmentDraft(first);
  expect(store.getComposerDraft(first)).toBeNull();
  expect(store.getComposerDraft(second)?.files).toHaveLength(1);
  expect(store.getComposerDraft({ environmentId, threadId })?.prompt).toBe("Unsent prompt");
  expect(useQuestionAttachmentPreparation.getState().counts[first]).toBeUndefined();
  expect(release).toHaveBeenCalledWith([image]);
  expect(revoke).toHaveBeenCalledWith(image.previewUrl);
  revoke.mockRestore();
});

it("keeps a download held before its attachments were set aside out of the next answer", () => {
  const key = questionAttachmentDraftId(environmentId, threadId, requestId, "first");
  const stale = holdQuestionAttachmentPreparation(key);
  expect(
    setQuestionAttachmentsAside(key, { environmentId, threadId }, { environmentId, threadId }),
  ).toEqual([]);
  const current = holdQuestionAttachmentPreparation(key);

  expect(stale.owns()).toBe(false);
  stale.release();
  expect(useQuestionAttachmentPreparation.getState().counts[key]).toBe(1);
  expect(current.owns()).toBe(true);
  current.release();
  expect(useQuestionAttachmentPreparation.getState().counts[key] ?? 0).toBe(0);
});

it("clears attachment drafts for requests the thread resolved, wherever they were answered", () => {
  const store = useComposerDraftStore.getState();
  const pending = RuntimeRequestId.make("pending");
  const resolved = RuntimeRequestId.make("resolved");
  const otherThread = ThreadId.make("thread-2");
  const keep = questionAttachmentDraftId(environmentId, threadId, pending, "first");
  const drop = questionAttachmentDraftId(environmentId, threadId, resolved, "first");
  const elsewhere = questionAttachmentDraftId(environmentId, otherThread, resolved, "first");
  for (const key of [keep, drop, elsewhere]) store.setPrompt(key, "Answer context");
  changeQuestionAttachmentPreparation(drop, 1);
  usePendingUserInputAnswers.setState({
    [userInputDraftKey(environmentId, threadId, resolved)]: { first: { customAnswer: "Sent" } },
  });

  // The thread's projection synchronizes with only `pending` left, e.g. after
  // `resolved` was answered on another device while no composer showed it.
  makeThreadRequestsResolvedAnnouncer(
    environmentId,
    threadId,
  )([
    { id: pending, status: "pending" },
    { id: resolved, status: "resolved" },
  ]);

  expect(store.getComposerDraft(keep)?.prompt).toBe("Answer context");
  expect(store.getComposerDraft(drop)).toBeNull();
  expect(store.getComposerDraft(elsewhere)?.prompt).toBe("Answer context");
  expect(useQuestionAttachmentPreparation.getState().counts[drop]).toBeUndefined();
  // An answered question's text was sent, so it does not come back as a draft.
  expect(store.getComposerDraft({ environmentId, threadId })).toBeNull();
  expect(usePendingUserInputAnswers.getState()).toEqual({});
});

// Stop cancels an open question; a provider timeout expires it. Neither sends the answer.
it.each(["cancelled"] as const)(
  "returns typed answers and their thread chips to the thread draft when a question is %s",
  (status) => {
    const store = useComposerDraftStore.getState();
    const request = RuntimeRequestId.make("stopped");
    const reference = threadContextRecord(
      { environmentId, threadId: ThreadId.make("reference-thread") },
      "Reference work",
    );
    const answer = `Purple, like ${formatInlineContextReference(threadContextReference(reference))}`;
    store.setPrompt({ environmentId, threadId }, "Earlier draft");
    const questionDraft = questionAttachmentDraftId(environmentId, threadId, request, "first");
    store.setThreadContexts(questionDraft, [reference]);
    store.addFiles(questionDraft, [
      {
        type: "file",
        id: "notes",
        name: "notes.txt",
        mimeType: "text/plain",
        sizeBytes: 5,
        file: new File(["notes"], "notes.txt", { type: "text/plain" }),
      },
    ]);
    const photo = {
      type: "image" as const,
      id: "photo",
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 5,
      previewUrl: "blob:photo",
      file: new File(["photo"], "photo.png", { type: "image/png" }),
    };
    store.addImages(questionDraft, [photo]);
    const savedPhoto = {
      id: "photo",
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 5,
      dataUrl: "data:image/png;base64,cGhvdG8=",
    };
    void store.syncPersistedAttachments(questionDraft, [savedPhoto]);
    usePendingUserInputAnswers.setState({
      [userInputDraftKey(environmentId, threadId, request)]: {
        first: { customAnswer: answer },
        second: { customAnswer: "  " },
        third: { customAnswer: "Also this" },
      },
    });

    makeThreadRequestsResolvedAnnouncer(environmentId, threadId)([{ id: request, status }]);

    expect(store.getComposerDraft({ environmentId, threadId })).toMatchObject({
      prompt: `Earlier draft\n\n${answer}\n\nAlso this`,
      threadContexts: [reference],
      files: [expect.objectContaining({ name: "notes.txt" })],
      images: [expect.objectContaining({ id: "photo" })],
      persistedAttachments: [savedPhoto],
    });
    expect(usePendingUserInputAnswers.getState()).toEqual({});
  },
);

const begunFor = (requestId: RuntimeRequestId) => {
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const target = questionAttachmentDraftId(environmentId, threadId, requestId, "first");
  usePendingUserInputAnswers.setState({ [key]: { first: { customAnswer: "Ash glaze" } } });
  useComposerDraftStore.getState().addFiles(target, [
    {
      type: "file",
      id: "file-1",
      name: "spec.txt",
      mimeType: "text/plain",
      sizeBytes: 4,
      file: new File(["spec"], "spec.txt", { type: "text/plain" }),
    },
  ]);
  return {
    key,
    filesOf: (
      draft: Parameters<ReturnType<typeof useComposerDraftStore.getState>["getComposerDraft"]>[0],
    ) =>
      useComposerDraftStore
        .getState()
        .getComposerDraft(draft)
        ?.files.map(({ name }) => name) ?? [],
    prompt: () =>
      useComposerDraftStore.getState().getComposerDraft({ environmentId, threadId })?.prompt ?? "",
    target,
  };
};

it("gives a dismissed question's text back, unless it was dismissed from here", () => {
  const request = RuntimeRequestId.make("crossed");
  const begun = begunFor(request);
  const announce = () =>
    makeThreadRequestsResolvedAnnouncer(
      environmentId,
      threadId,
    )([{ id: request, kind: "user_input", status: "resolved" }]);
  dismissedHere.add(begun.key);
  announce();
  expect(begun.prompt()).toBe("");
  expect(begun.filesOf(begun.target)).toEqual([]);

  dismissedHere.clear();
  begunFor(request);
  announce();
  expect(begun.prompt()).toBe("Ash glaze");
  expect(begun.filesOf({ environmentId, threadId })).toEqual(["spec.txt"]);
});

it.each(["cancelled", "expired", "resolved"] as const)(
  "leaves what was begun in a conversation that waits there, once its question is %s",
  (status) => {
    const request = RuntimeRequestId.make("waited");
    const begun = begunFor(request);
    placeQuestion(begun.key, {
      waiting: "environment-1:asker",
      threadId,
      botId: null,
      requestId: request,
      createdAt: "2027-01-04T09:01:00.000Z",
      questions: [],
    });
    makeThreadRequestsResolvedAnnouncer(
      environmentId,
      threadId,
    )([{ id: request, kind: "user_input", status }]);
    expect(begun.prompt()).toBe("");
    expect(useUnsentAnswerText.getState()).toEqual({ [begun.key]: { first: ["Ash glaze"] } });
    expect(begun.filesOf(begun.target)).toEqual(["spec.txt"]);
  },
);
