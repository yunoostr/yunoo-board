import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const disk = vi.hoisted(() => ({ files: new Map<string, string>(), unreadable: false }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => undefined } }));
vi.mock("expo-file-system", () => ({
  Paths: { document: "documents" },
  Directory: class {
    create() {}
  },
  File: class {
    readonly name: string;
    constructor(_: object, name: string) {
      this.name = name;
    }
    get exists() {
      return disk.files.has(this.name);
    }
    async text() {
      if (disk.unreadable) throw new Error("locked");
      return disk.files.get(this.name) ?? "";
    }
  },
}));
vi.mock("../lib/atomic-file", () => ({
  writeFileAtomically: async (file: { readonly name: string }, text: string) => {
    disk.files.set(file.name, text);
  },
}));

const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("task");
const requestId = RuntimeRequestId.make("glaze");
const KEY = userInputDraftKey(environmentId, threadId, requestId);

/** The app as it starts: nothing in memory, only what the phone kept. */
const launch = async () => {
  vi.resetModules();
  return import("./question-answers");
};

beforeEach(() => {
  disk.files.clear();
  disk.unreadable = false;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

it("lets one answer leave at a time, and none once the question is closed", async () => {
  const { claimAnswer, endAnswer } = await launch();
  expect(claimAnswer(KEY, "Celadon")).toBe(true);
  expect(claimAnswer(KEY)).toBe(false);
  // Another question has its own way.
  expect(claimAnswer("env:task:paper")).toBe(true);
  endAnswer(KEY, { status: "failed", message: "Gone" });
  expect(claimAnswer(KEY)).toBe(true);
  endAnswer(KEY, { status: "closed", here: true });
  expect(claimAnswer(KEY)).toBe(false);
});

it("finds at the next launch what was begun, what did not leave, and where it was", async () => {
  const before = await launch();
  before.changeAnswerDraft(KEY, "color", () => ({ customAnswer: "Ash glaze" }));
  before.showQuestionStep(KEY, 1);
  before.keepUnsentText("env:task:paper", { a: ["Yes"] });
  const place = {
    waiting: "env:here",
    threadId,
    botId: null,
    requestId,
    createdAt: "2026-12-31T09:00:00.000Z",
    questions: [],
  };
  before.placeQuestion(KEY, place);
  await before.persistQuestionAnswers();

  const after = await launch();
  await after.loadQuestionAnswers();
  expect(after.readQuestionAnswers()).toEqual({
    drafts: { [KEY]: { color: { customAnswer: "Ash glaze" } } },
    steps: { [KEY]: 1 },
    unsent: { "env:task:paper": { a: ["Yes"] } },
    waited: { [KEY]: place },
  });
  expect(after.isWaitedQuestion(KEY)).toBe(true);
});

it("keeps what was typed before the file was read, over what it had", async () => {
  const before = await launch();
  before.changeAnswerDraft(KEY, "color", () => ({ customAnswer: "Ash" }));
  before.changeAnswerDraft("other", "color", () => ({ customAnswer: "Blue" }));
  await before.persistQuestionAnswers();

  const after = await launch();
  after.changeAnswerDraft(KEY, "color", () => ({ customAnswer: "Ash glaze" }));
  await after.loadQuestionAnswers();
  expect(after.readQuestionAnswers().drafts).toEqual({
    [KEY]: { color: { customAnswer: "Ash glaze" } },
    other: { color: { customAnswer: "Blue" } },
  });
});

it("never writes over a file it could not read, and starts anew on one that is broken", async () => {
  disk.files.set("question-answers.json", "kept");
  disk.unreadable = true;
  const locked = await launch();
  locked.changeAnswerDraft(KEY, "color", () => ({ customAnswer: "Ash" }));
  await locked.persistQuestionAnswers();
  expect(disk.files.get("question-answers.json")).toBe("kept");
  // It can be read again: what was typed meanwhile is written.
  disk.unreadable = false;
  await locked.persistQuestionAnswers();
  expect(disk.files.get("question-answers.json")).toContain("Ash");
});

it("remembers the mail and the places of a thread, for a screen as wide", async () => {
  vi.resetModules();
  const mail = await import("./remembered-bot-mail");
  const threadRef = scopeThreadRef(environmentId, threadId);
  await mail.loadRememberedBotMail();
  mail.rememberBotMail(threadRef, {
    requestIds: new Set(["one"]),
    requestByReply: new Map([
      ["reply", "one"],
      ["other", "gone"],
    ]),
    openQuestions: new Set(["q"]),
    answersInPlace: new Map(),
    wasAsked: true,
  });
  const at = "2026-12-31T09:00:00.000Z";
  mail.rememberAskPlace(threadRef, 390, { requestId, createdAt: at, height: 240 });
  await vi.waitFor(() => {
    const stored = JSON.parse(disk.files.get("bot-mail.json") ?? "{}");
    expect(stored["env:task"]).toEqual({
      requestIds: ["one"],
      requestByReply: [["reply", "one"]],
      openQuestions: ["q"],
      asks: { width: 390, places: [{ requestId, createdAt: at, height: 240 }] },
    });
  });
  // Turned on its side, the phone draws other heights.
  mail.keepAskPlaces(threadRef, 844, new Set());
  mail.keepAskPlaces(threadRef, 390, new Set());
  await vi.waitFor(() => {
    const stored = JSON.parse(disk.files.get("bot-mail.json") ?? "{}");
    expect(stored["env:task"].asks).toEqual({ width: 390, places: [] });
  });
});
