import {
  DesktopAppleSpeechLiveFeedInputSchema,
  DesktopAppleSpeechLiveSessionInputSchema,
  DesktopAppleSpeechLiveStartInputSchema,
  DesktopAppleSpeechResultSchema,
  DesktopAppleSpeechTranscribeInputSchema,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as AppleSpeech from "../../speech/AppleSpeech.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const appleSpeechAvailable = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_AVAILABLE_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(Schema.String),
  handler: Effect.fn("desktop.ipc.appleSpeech.available")(function* () {
    return yield* (yield* AppleSpeech.AppleSpeech).supportedLocales;
  }),
});

export const appleSpeechPrepare = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_PREPARE_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(64)),
  result: DesktopAppleSpeechResultSchema,
  handler: Effect.fn("desktop.ipc.appleSpeech.prepare")(function* (locale) {
    return yield* (yield* AppleSpeech.AppleSpeech).prepare(locale);
  }),
});

export const appleSpeechTranscribe = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_TRANSCRIBE_CHANNEL,
  payload: DesktopAppleSpeechTranscribeInputSchema,
  result: DesktopAppleSpeechResultSchema,
  handler: Effect.fn("desktop.ipc.appleSpeech.transcribe")(function* ({ locale, pcm }) {
    return yield* (yield* AppleSpeech.AppleSpeech).transcribe(locale, pcm);
  }),
});

export const appleSpeechLiveStart = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_LIVE_START_CHANNEL,
  payload: DesktopAppleSpeechLiveStartInputSchema,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.appleSpeech.live.start")(function* (input, event) {
    const renderer = event === undefined ? undefined : Electron.webContents.fromId(event.sender.id);
    if (renderer === undefined) return false;
    return yield* (yield* AppleSpeech.AppleSpeech).startLive(input, (text) =>
      Effect.sync(() => {
        if (!renderer.isDestroyed())
          renderer.send(IpcChannels.APPLE_SPEECH_LIVE_TEXT_CHANNEL, text);
      }),
    );
  }),
});

export const appleSpeechLiveFeed = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_LIVE_FEED_CHANNEL,
  payload: DesktopAppleSpeechLiveFeedInputSchema,
  result: Schema.Boolean,
  handler: Effect.fnUntraced(function* ({ id, pcm }) {
    return yield* (yield* AppleSpeech.AppleSpeech).feedLive(id, pcm);
  }),
});

export const appleSpeechLiveFinish = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_LIVE_FINISH_CHANNEL,
  payload: DesktopAppleSpeechLiveSessionInputSchema,
  result: DesktopAppleSpeechResultSchema,
  handler: Effect.fn("desktop.ipc.appleSpeech.live.finish")(function* ({ id }) {
    return yield* (yield* AppleSpeech.AppleSpeech).finishLive(id);
  }),
});

export const appleSpeechLiveCancel = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_LIVE_CANCEL_CHANNEL,
  payload: DesktopAppleSpeechLiveSessionInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.appleSpeech.live.cancel")(function* ({ id }) {
    yield* (yield* AppleSpeech.AppleSpeech).cancelLive(id);
  }),
});
