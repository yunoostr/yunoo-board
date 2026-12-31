import type { DesktopAppleSpeechLiveText, DesktopBridge } from "@yunoo/contracts";
import { VoiceInputController } from "@yunoo/client-runtime/voice-input";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { fakeTimers, stubGlobal } from "../../test/render";
import { captureMicrophone } from "../../test/microphone";
import { createAppleSpeechVoiceInputPlatform } from "./browserVoiceInput";

/** Dictates "un", "deux", "trois" over `live`, as the desktop app would answer it. */
async function dictate(
  live: Partial<NonNullable<NonNullable<DesktopBridge["appleSpeech"]>["live"]>> | undefined,
  options: {
    streaming?: boolean;
    end?: "stop" | "cancel";
    beforeSound?: (start: () => number) => void;
  } = {},
) {
  using microphone = captureMicrophone();
  const listeners = new Set<(text: DesktopAppleSpeechLiveText) => void>();
  const fed: number[] = [];
  let id = "";
  const start = live?.start ?? (async () => true);
  const bridge = {
    feed: vi.fn(async ({ pcm }: { id: string; pcm: Uint8Array }) => {
      fed.push(new Float32Array(pcm.slice().buffer)[0]!);
      return true;
    }),
    finish: vi.fn(async (_input: { id: string }): Promise<{ ok: true; value: string }> => ({
      ok: true,
      value: "live text",
    })),
    cancel: vi.fn(async (_input: { id: string }) => {}),
    onText: (listener: (text: DesktopAppleSpeechLiveText) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    ...live,
    start: vi.fn(async (input: { id: string; locale: string }) => {
      id = input.id;
      return start(input);
    }),
  };
  const transcribe = vi.fn(async ({ pcm }: { locale: string; pcm: Uint8Array }) => ({
    ok: true as const,
    value: `${pcm.byteLength / 4} samples`,
  }));
  const prepare = vi.fn(async () => ({ ok: true, value: "fr-FR" }));
  using _bridge = stubGlobal("desktopBridge", {
    appleSpeech: {
      supportedLocales: async () => ["fr-FR"],
      prepare,
      transcribe,
      ...(live ? { live: bridge } : {}),
    },
  });
  const onText = vi.fn();
  const platform = createAppleSpeechVoiceInputPlatform({
    hasAudioConsent: () => true,
    getStreamingEnabled: () => options.streaming ?? true,
    getTranscriptionOptions: () => DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
    getMicrophoneId: () => "",
    onLevel() {},
    onDurationLimit() {},
    onText,
    onError() {},
  });
  const commitDraft = vi.fn();
  const controller = new VoiceInputController({
    retryFailedRecording: true,
    recorder: platform.recorder,
    getTranscriber: () => platform.transcriber,
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => undefined,
    releaseRecording: async () => platform.cancelRecording(),
    deleteRecording: platform.deleteRecording,
    readDraft: () => ({ ownerKey: "draft", text: "", selection: { start: 0, end: 0 } }),
    commitDraft,
    onStateChange() {},
  });
  await controller.start();
  if (options.beforeSound) {
    await vi.waitFor(() => expect(prepare).toHaveBeenCalled());
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    options.beforeSound(() => bridge.start.mock.calls.length);
  }
  for (const sample of [1, 2, 3]) microphone.feed(new Float32Array([sample]));
  const say = (text: Omit<DesktopAppleSpeechLiveText, "id">, from = id) =>
    listeners.forEach((listener) => listener({ id: from, ...text }));
  if (live && options.streaming !== false)
    await vi.waitFor(() => expect(bridge.start).toHaveBeenCalled());
  say({ committed: "un ", tentative: "de" });
  say({ committed: "someone else", tentative: "" }, "another");
  if (options.end === "cancel") {
    controller.cancel();
    await vi.waitFor(() => expect(controller.currentState.phase).toBe("idle"));
  } else await controller.stop();
  say({ committed: "too late", tentative: "" });
  return { bridge, transcribe, commitDraft, onText, fed, listeners, controller };
}

it("shows words while recording, then commits the live transcript without a second pass", async () => {
  const result = await dictate({});
  expect(result.bridge.start).toHaveBeenCalledExactlyOnceWith({
    id: expect.any(String),
    locale: "fr-FR",
  });
  expect(result.fed).toEqual([1, 2, 3]);
  expect(result.onText.mock.calls).toEqual([[{ committed: "un ", tentative: "de" }]]);
  expect(result.commitDraft).toHaveBeenCalledExactlyOnceWith("live text", expect.anything());
  expect(result.transcribe).not.toHaveBeenCalled();
  expect(result.bridge.cancel).not.toHaveBeenCalled();
  expect(result.listeners.size).toBe(0);
});

it("starts with the first sound, however long the microphone prompt stayed open", async () => {
  const result = await dictate(
    {},
    { beforeSound: (starts) => expect(starts(), "started before any sound").toBe(0) },
  );
  expect(result.bridge.start).toHaveBeenCalledOnce();
  expect(result.fed).toEqual([1, 2, 3]);
});

it("sends one piece at a time", async () => {
  const events: string[] = [];
  const result = await dictate({
    feed: async () => {
      events.push("in");
      // Long enough for a second piece to come in, if it did not wait.
      for (let turn = 0; turn < 20; turn++) await Promise.resolve();
      events.push("out");
      return true;
    },
  });
  expect(events).toEqual(["in", "out", "in", "out", "in", "out"]);
  expect(result.commitDraft).toHaveBeenCalledExactlyOnceWith("live text", expect.anything());
});

it.each([
  ["is missing", undefined],
  ["does not start", { start: async () => false }],
  ["breaks while recording", { feed: async () => false }],
  ["throws", { feed: () => Promise.reject(new Error("gone")) }],
  ["cannot finish", { finish: async () => ({ ok: false as const, code: "failed" as const }) }],
])("transcribes the whole recording when live transcription %s", async (_name, live) => {
  const result = await dictate(live);
  expect(result.transcribe).toHaveBeenCalledOnce();
  expect(result.commitDraft).toHaveBeenCalledExactlyOnceWith("3 samples", expect.anything());
  expect(result.listeners.size).toBe(0);
});

it("transcribes the whole recording when the last words never come", async () => {
  using _timers = fakeTimers();
  const result = await dictate({
    finish: () => {
      void vi.advanceTimersByTimeAsync(10_000);
      return new Promise(() => {});
    },
  });
  expect(result.bridge.cancel).toHaveBeenCalledOnce();
  expect(result.commitDraft).toHaveBeenCalledExactlyOnceWith("3 samples", expect.anything());
});

it("stays off with streaming off, and stops at once on cancel", async () => {
  const off = await dictate({}, { streaming: false });
  expect(off.bridge.start).not.toHaveBeenCalled();
  expect(off.commitDraft).toHaveBeenCalledExactlyOnceWith("3 samples", expect.anything());

  const cancelled = await dictate({}, { end: "cancel" });
  expect(cancelled.bridge.cancel).toHaveBeenCalledOnce();
  expect(cancelled.bridge.finish).not.toHaveBeenCalled();
  expect(cancelled.commitDraft).not.toHaveBeenCalled();
  expect(cancelled.transcribe).not.toHaveBeenCalled();
  expect(cancelled.listeners.size).toBe(0);
});
