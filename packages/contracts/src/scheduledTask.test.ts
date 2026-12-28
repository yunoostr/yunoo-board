import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  ScheduledTask,
  ScheduledTaskError,
  ScheduledTaskUpsertInput,
  ScheduledTaskUpsertSchedule,
} from "./scheduledTask.ts";
const decodeUpsertSchedule = Schema.decodeUnknownSync(ScheduledTaskUpsertSchedule);
const decodeTask = Schema.decodeUnknownSync(ScheduledTask);
const decodeUpsertInput = Schema.decodeUnknownSync(ScheduledTaskUpsertInput);

const storedTask = {
  id: "scheduled-task:1",
  title: "Triage",
  prompt: "Triage the issues",
  enabled: true,
  schedule: { type: "interval", everyMs: 60_000 },
  projectId: "project:1",
  threadId: null,
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: "2026-12-16T09:00:00.000Z",
  updatedAt: "2026-12-16T09:00:00.000Z",
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
};

describe("ScheduledTaskSchedule", () => {
  it("accepts a one-time run only with an offset", () => {
    for (const runAt of ["2026-11-03T09:00Z", "2026-11-03T09:00:00.000-08:00"]) {
      expect(decodeUpsertSchedule({ type: "once", runAt })).toEqual({ type: "once", runAt });
    }
    for (const runAt of [
      "2026-11-03T09:00",
      "2026-13-03T09:00Z",
      "2026-02-30T09:00Z",
      "9999-12-31T23:30-01:00",
      "0000-01-01T00:00+00:01",
      "tomorrow",
    ]) {
      expect(() => decodeUpsertSchedule({ type: "once", runAt })).toThrow();
    }
  });
});

it.each(["literal", "{{body.bad", "{{unknown.field}}"])(
  "rejects invalid dedupe template %s",
  (replayKey) => {
    expect(() => decodeUpsertSchedule({ type: "webhook", dedupe: { replayKey } })).toThrow();
    expect(() =>
      decodeUpsertSchedule({ type: "webhook", dedupe: { coalesceKey: replayKey } }),
    ).toThrow();
  },
);

describe("ScheduledTask settingsStamp", () => {
  it("goes without one, as an older server or client does", () => {
    const { id: _id, createdBy: _by, createdAt: _at, ...input } = storedTask;
    expect("settingsStamp" in decodeTask(storedTask)).toBe(false);
    expect("basedOn" in decodeUpsertInput(input)).toBe(false);
    expect(decodeTask({ ...storedTask, settingsStamp: "a" }).settingsStamp).toBe("a");
    expect(decodeUpsertInput({ ...input, basedOn: "a" }).basedOn).toBe("a");
  });

  it("decodes a refusal for a reason it does not know, or none", () => {
    const decodeError = Schema.decodeUnknownSync(ScheduledTaskError);
    const refused = { _tag: "ScheduledTaskError", message: "Refused" };
    expect(decodeError(refused).reason).toBeUndefined();
    expect(decodeError({ ...refused, reason: "newer" }).reason).toBe("newer");
  });
});

describe("ScheduledTask botId", () => {
  it("decodes a task with or without a bot", () => {
    expect(decodeTask({ ...storedTask, botId: "arthur" }).botId).toBe("arthur");
    expect("botId" in decodeTask(storedTask)).toBe(false);
  });

  it("tells an omitted bot, which keeps the stored one, from a cleared one", () => {
    const { id: _id, createdBy: _by, createdAt: _at, ...input } = storedTask;
    expect("botId" in decodeUpsertInput(input)).toBe(false);
    expect(decodeUpsertInput({ ...input, botId: null }).botId).toBeNull();
    expect(decodeUpsertInput({ ...input, botId: "arthur" }).botId).toBe("arthur");
    expect(() => decodeUpsertInput({ ...input, botId: "../arthur" })).toThrow();
  });
});
