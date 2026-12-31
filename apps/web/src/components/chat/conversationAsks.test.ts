import {
  askPlaceRow,
  type ConversationAsk,
  openAskOf,
  type OpenAsk,
} from "@yunoo/client-runtime/state/conversationAsks";
import {
  EnvironmentId,
  InboxItemId,
  type InboxQuestionItem,
  IsoDateTime,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { withQuestionRows } from "./conversationAsks";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

const iso = Schema.decodeSync(IsoDateTime);
const at = (minute: number) => `2027-01-04T09:${String(minute).padStart(2, "0")}:00.000Z`;
const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("task");
const OWN = { environmentId, threadId, botId: null };

const question = (
  id: string,
  minute: number,
  responseCapability: InboxQuestionItem["responseCapability"] = "live",
): OpenAsk => ({
  kind: "question",
  requestId: RuntimeRequestId.make(id),
  createdAt: at(minute),
  environmentId,
  threadId,
  botId: null,
  waited: true,
  question: {
    id: InboxItemId.make(`question:${id}`),
    kind: "question",
    threadId,
    botId: null,
    projectId: ProjectId.make("project"),
    title: "The bowls",
    summary: "",
    createdAt: iso(at(minute)),
    readAt: null,
    doneAt: null,
    requestId: RuntimeRequestId.make(id),
    responseCapability,
    questions: [],
  },
});

/** Only what decides where a question goes. */
const row = (
  id: string,
  kind: "event" | "assistant-meta" | "live-status",
  minute: number | null,
  foldRunId?: string,
) =>
  ({
    kind,
    id,
    createdAt: minute === null ? null : at(minute),
    ...(foldRunId === undefined ? {} : { foldRunId: RunId.make(foldRunId) }),
  }) as MessagesTimelineRow;

const place = (rows: MessagesTimelineRow[], ...asks: ConversationAsk[]) =>
  withQuestionRows(rows, asks, null, OWN, new Set()).map(({ id }) => id);

describe("openAskOf", () => {
  const first = question("first", 1);
  const second = question("second", 2);

  it("opens the oldest, or the one the person chose", () => {
    expect(openAskOf([first, second], undefined)).toBe(first);
    expect(openAskOf([first, second], "second")).toBe(second);
    // The one that was chosen is answered: the turn comes back to the oldest.
    expect(openAskOf([first, second], "gone")).toBe(first);
  });

  it("passes over a question that nothing can answer while another can be", () => {
    const stopped = question("stopped", 0, "not_resumable");
    expect(openAskOf([stopped, second], undefined)).toBe(second);
    expect(openAskOf([stopped], undefined)).toBe(stopped);
    expect(openAskOf([], undefined)).toBeNull();
  });
});

describe("withQuestionRows", () => {
  it("leaves the rows as they are when nothing is asked", () => {
    const rows = [row("a", "event", 1)];
    expect(withQuestionRows(rows, [], null, OWN, new Set())).toBe(rows);
  });

  it("puts a question where it came, never between a reply and its last line", () => {
    const rows = [
      row("a", "event", 1),
      row("b", "event", 3),
      row("b-meta", "assistant-meta", 5),
      row("c", "event", 6),
    ];
    expect(place(rows, question("q", 2))).toEqual(["a", "question:q", "b", "b-meta", "c"]);
    expect(place(rows, question("q", 4))).toEqual(["a", "b", "b-meta", "question:q", "c"]);
    expect(place(rows, question("q", 9))).toEqual(["a", "b", "b-meta", "c", "question:q"]);
  });

  it("never puts one inside work that folds, nor under what the agent does now", () => {
    const rows = [
      row("a", "event", 1),
      row("folded", "event", 3, "run"),
      row("live", "live-status", 1),
    ];
    expect(place(rows, question("q", 2))).toEqual(["a", "folded", "question:q", "live"]);
  });

  it("leaves out what was answered before the loaded part, and keeps what still waits", () => {
    const rows = [row("a", "event", 5)];
    const kept = askPlaceRow({
      requestId: RuntimeRequestId.make("old"),
      createdAt: at(1),
      height: 40,
    });
    expect(place(rows, kept)).toEqual(["a"]);
    expect(place(rows, question("q", 1))).toEqual(["question:q", "a"]);
  });
});
