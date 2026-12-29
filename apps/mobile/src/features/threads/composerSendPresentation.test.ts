import { describe, expect, it } from "vite-plus/test";

import {
  composerTrailingActions,
  resolveComposerSendPresentation,
} from "./composerSendPresentation";

const idle = {
  editingQueuedMessage: false,
  running: false,
  canSteer: false,
  followUpBehavior: "queue",
  deliveryDeferred: false,
} as const;

describe("resolveComposerSendPresentation", () => {
  it("never promises steering the provider cannot do", () => {
    const presentation = resolveComposerSendPresentation({
      ...idle,
      running: true,
      canSteer: false,
      followUpBehavior: "steer",
    });

    expect(presentation.label).toBe("Queue");
    expect(presentation.action).toBe("queue");
    expect(presentation.alternate).toBeNull();
    expect(presentation.offersFollowUpChoice).toBe(false);
  });
});

describe("composerTrailingActions", () => {
  const actions = (state: Partial<Parameters<typeof composerTrailingActions>[0]> = {}) =>
    composerTrailingActions({
      canStop: true,
      canResume: false,
      hasContent: false,
      editingQueuedMessage: false,
      showsSend: true,
      ...state,
    });

  it("puts Stop in Send's place while there is nothing to send", () => {
    expect(actions()).toEqual(["stop"]);
    expect(actions({ showsSend: false })).toEqual(["stop"]);
  });

  it("keeps Stop beside Send while a message is typed", () => {
    expect(actions({ hasContent: true })).toEqual(["stop", "send"]);
  });

  it("keeps Stop while a queued message is edited, even once emptied", () => {
    expect(actions({ editingQueuedMessage: true, hasContent: true })).toEqual(["stop", "send"]);
    expect(actions({ editingQueuedMessage: true })).toEqual(["stop", "send"]);
  });

  it("keeps Stop while dictating into a draft", () => {
    expect(actions({ hasContent: true, showsSend: false })).toEqual(["stop"]);
  });

  it("offers Resume only when nothing runs and there is nothing to send", () => {
    const resting = { canStop: false, canResume: true };
    expect(actions(resting)).toEqual(["resume"]);
    expect(actions({ ...resting, showsSend: false })).toEqual([]);
    expect(actions({ ...resting, hasContent: true })).toEqual(["send"]);
    expect(actions({ ...resting, editingQueuedMessage: true })).toEqual(["send"]);
  });
});
