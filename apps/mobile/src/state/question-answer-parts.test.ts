import {
  makeThreadRequestsResolvedAnnouncer,
  userInputDraftKey,
} from "@yunoo/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  /** The files that cannot be read. */
  locked: new Set<string>(),
  /** What the read of the message fields waits for. */
  slow: Promise.resolve(),
}));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => undefined } }));
vi.mock("expo-file-system", () => ({
  Paths: { document: { uri: "file:///documents" } },
  FileMode: {},
  Directory: class {
    create() {}
    list() {
      return [];
    }
  },
  File: class {
    readonly name: string;
    constructor(...parts: ReadonlyArray<string | object>) {
      this.name = String(parts.at(-1));
    }
    get exists() {
      return disk.files.has(this.name);
    }
    create() {}
    async text() {
      if (this.name === FIELDS) await disk.slow;
      if (disk.locked.has(this.name)) throw new Error("locked");
      return disk.files.get(this.name) ?? "";
    }
    write(text: string) {
      disk.files.set(this.name, text);
    }
  },
}));
vi.mock("../lib/atomic-file", () => ({
  writeFileAtomically: async (file: { readonly name: string }, text: string) => {
    disk.files.set(file.name, text);
  },
}));
vi.mock("../lib/uuid", () => ({ uuidv4: () => "uuid", randomHex: () => "0000" }));
vi.mock("../lib/composerImages", () => ({}));
vi.mock("../lib/attachmentUpload", () => ({}));
vi.mock("../features/sharing/incoming-share-storage", () => ({
  loadIncomingShareDrafts: async () => [],
}));
vi.mock("./assets", () => ({ assetEnvironment: {} }));
vi.mock("./attachments", () => ({ attachmentEnvironment: {} }));
vi.mock("./session", () => ({ environmentSession: {} }));
vi.mock("./entities", () => ({ useServerConfigs: () => new Map() }));
vi.mock("./composer-attachment-uploads", () => ({}));

const FIELDS = "drafts.json";
const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("task");
const requestId = RuntimeRequestId.make("glaze");
const KEY = userInputDraftKey(environmentId, threadId, requestId);
const FIELD = "env:task";

/** The app starts again on what the phone kept, and learns that the question closed meanwhile. */
const relaunch = async () => {
  vi.resetModules();
  const { makeThreadRequestsResolvedAnnouncer: announcer } =
    await import("@yunoo/client-runtime/state/thread-requests");
  await import("./question-answer-parts");
  const fields = await import("./use-composer-drafts");
  const answers = await import("./question-answers");
  const announce: ReturnType<typeof makeThreadRequestsResolvedAnnouncer> = announcer(
    environmentId,
    threadId,
  );
  announce([{ id: requestId, status: "cancelled" }]);
  await answers.loadQuestionAnswers();
  return { answers, fields };
};

beforeEach(() => {
  disk.locked.clear();
  disk.slow = Promise.resolve();
  disk.files = new Map([
    [
      "question-answers.json",
      JSON.stringify({
        drafts: { [KEY]: { color: { customAnswer: "Ash glaze" } } },
        steps: {},
        unsent: {},
        waited: {},
      }),
    ],
    [
      FIELDS,
      JSON.stringify({
        schemaVersion: 1,
        drafts: { [FIELD]: { text: "Book the kiln", attachments: [] } },
      }),
    ],
  ]);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

it("gives what was begun back to the message field, after what waits there from the last launch", async () => {
  let read = () => {};
  disk.slow = new Promise((resolve) => (read = resolve));
  const { answers, fields } = await relaunch();
  // The answers were read first.
  expect(answers.readQuestionAnswers().drafts[KEY]).toBeDefined();
  read();
  await vi.waitFor(() => expect(answers.readQuestionAnswers().drafts).toEqual({}));
  expect(fields.getComposerDraftSnapshot(FIELD).text).toBe("Book the kiln\n\nAsh glaze");
});

it("leaves what was begun where it is while the message fields cannot be read", async () => {
  disk.locked.add(FIELDS);
  const { answers, fields } = await relaunch();
  await expect(fields.waitForComposerDraftsLoaded()).rejects.toThrow();
  expect(answers.readQuestionAnswers().drafts[KEY]).toEqual({
    color: { customAnswer: "Ash glaze" },
  });
  // The next launch can read them.
  disk.locked.clear();
  const next = await relaunch();
  await vi.waitFor(() =>
    expect(next.fields.getComposerDraftSnapshot(FIELD).text).toBe("Book the kiln\n\nAsh glaze"),
  );
});
