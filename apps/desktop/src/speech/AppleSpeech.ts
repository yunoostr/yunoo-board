import type { DesktopAppleSpeechLiveText, DesktopAppleSpeechResult } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

const SAMPLE_RATE = 16_000;
const MAX_PCM_BYTES = SAMPLE_RATE * Float32Array.BYTES_PER_ELEMENT * 5 * 60;
// Preparing a language for the first time downloads Apple's model.
const PREPARE_TIMEOUT = Duration.minutes(10);
const TRANSCRIBE_TIMEOUT = Duration.minutes(5);

// The page sends a piece every half second: a longer silence means it is gone.
const LIVE_IDLE_TIMEOUT = Duration.seconds(10);
// Five minutes of recording and its last words.
const LIVE_TIMEOUT = Duration.minutes(6);
const MAX_LIVE_PIECE_BYTES = 1024 * 1024;

/** Logged when the helper fails, so it never carries what was said. */
class AppleSpeechHelperError extends Schema.TaggedError<AppleSpeechHelperError>()(
  "AppleSpeechHelperError",
  { reason: Schema.Literals(["idle", "unreadable-output"]) },
) {}

// A decoding error quotes the text it could not read: what was said must not reach the log.
const unreadableOutput = Effect.mapError(
  () => new AppleSpeechHelperError({ reason: "unreadable-output" }),
);
const OutputLine = Schema.Struct({ value: Schema.String });
const decodeOutputJson = Schema.decodeUnknownEffect(Schema.fromJsonString(OutputLine));
const decodeOutput = (output: string) => decodeOutputJson(output).pipe(unreadableOutput);
const decodeLiveLineJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Union([
      OutputLine,
      Schema.Struct({ committed: Schema.String, tentative: Schema.String }),
    ]),
  ),
);
const decodeLiveLine = (line: string) => decodeLiveLineJson(line).pipe(unreadableOutput);

type LiveTranscription = {
  readonly id: string;
  /** Holds one piece, so `feed` waits while the helper is behind. */
  readonly audio: Queue.Queue<Uint8Array, Cause.Done>;
  readonly result: Deferred.Deferred<DesktopAppleSpeechResult>;
  bytes: number;
  feeding: boolean;
};

/** 16 kHz mono Float32 PCM to a 16-bit WAV that AVAudioFile reads. */
function encodeSpeechWav(pcmBytes: Uint8Array): Uint8Array {
  // Float32Array needs a 4-byte-aligned offset; copy a view that is not (Buffer.slice is a view).
  const aligned =
    pcmBytes.byteOffset % Float32Array.BYTES_PER_ELEMENT === 0
      ? pcmBytes
      : new Uint8Array(pcmBytes);
  const samples = new Float32Array(
    aligned.buffer,
    aligned.byteOffset,
    aligned.byteLength / Float32Array.BYTES_PER_ELEMENT,
  );
  const wav = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(wav.buffer);
  const ascii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index++)
      view.setUint8(offset + index, text.charCodeAt(index));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => {
    const clamped = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
    view.setInt16(44 + index * 2, Math.round(clamped * 0x7fff), true);
  });
  return wav;
}

export class AppleSpeech extends Context.Service<
  AppleSpeech,
  {
    readonly supportedLocales: Effect.Effect<readonly string[]>;
    readonly prepare: (locale: string) => Effect.Effect<DesktopAppleSpeechResult>;
    readonly transcribe: (
      locale: string,
      pcm: Uint8Array,
    ) => Effect.Effect<DesktopAppleSpeechResult>;
    /** One live transcription at a time; `DesktopBridge.appleSpeech.live` documents these calls. */
    readonly startLive: (
      input: { readonly id: string; readonly locale: string },
      onText: (text: DesktopAppleSpeechLiveText) => Effect.Effect<void>,
    ) => Effect.Effect<boolean>;
    readonly feedLive: (id: string, pcm: Uint8Array) => Effect.Effect<boolean>;
    readonly finishLive: (id: string) => Effect.Effect<DesktopAppleSpeechResult>;
    readonly cancelLive: (id: string) => Effect.Effect<void>;
  }
>()("@yunoo/desktop/speech/AppleSpeech") {}

const unavailable: DesktopAppleSpeechResult = { ok: false, code: "unavailable" };
const failed: DesktopAppleSpeechResult = { ok: false, code: "failed" };

export const layer = Layer.effect(
  AppleSpeech,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fileSystem = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const hostEnvironment = yield* HostProcess.Environment;
    const kernelRelease = yield* HostProcess.KernelRelease;

    let helper: string | undefined;
    // macOS 26 is Darwin 25, the helper's minimum deployment target.
    if (environment.platform === "darwin" && Number.parseInt(kernelRelease, 10) >= 25) {
      const candidate = environment.isPackaged
        ? environment.path.join(environment.resourcesPath, "apple-speech", "yunoo-apple-speech")
        : environment.path.join(
            environment.rootDir,
            "native",
            "apple-speech",
            "build",
            environment.processArch,
            "yunoo-apple-speech",
          );
      if (yield* fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false)))
        helper = candidate;
    }

    const run = (args: readonly string[], timeout: Duration.Input) =>
      Effect.scoped(
        Effect.gen(function* () {
          if (helper === undefined) return unavailable;
          const handle = yield* spawner.spawn(
            ChildProcess.make(helper, args, { stdin: "ignore", env: hostEnvironment }),
          );
          const [stdout, stderr, exitCode] = yield* Effect.all(
            [
              handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
              handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
              handle.exitCode,
            ],
            { concurrency: "unbounded" },
          );
          switch (Number(exitCode)) {
            case 0:
              return { ok: true, value: (yield* decodeOutput(stdout)).value } as const;
            case 2:
              return { ok: false, code: "unsupported-locale" } as const;
            case 3:
              return unavailable;
            default:
              yield* Effect.logWarning("Apple Speech helper failed", { exitCode, stderr });
              return failed;
          }
        }),
      ).pipe(
        // Leaving the scope kills a helper that outlives its timeout.
        Effect.timeoutOrElse({ duration: timeout, orElse: () => Effect.succeed(failed) }),
        Effect.catch((cause) =>
          Effect.logWarning("Apple Speech helper did not run", { cause }).pipe(Effect.as(failed)),
        ),
      );

    // Only a definite answer is kept; a slow or failed probe is asked again next time.
    let locales: readonly string[] | undefined;
    const supportedLocales = Effect.suspend(() =>
      locales === undefined
        ? run(["available"], Duration.seconds(10)).pipe(
            Effect.map((result) => {
              if (result.ok) locales = result.value.split(",").filter(Boolean);
              else if (result.code === "unavailable") locales = [];
              return locales ?? [];
            }),
          )
        : Effect.succeed(locales),
    );

    const pending = new Map<string, Effect.Effect<DesktopAppleSpeechResult>>();
    const preparePermit = yield* Semaphore.make(1);
    const getPendingPrepare = Effect.fn("AppleSpeech.getPendingPrepare")(function* (
      locale: string,
    ) {
      const existing = pending.get(locale);
      if (existing) return existing;
      const preparation = yield* Effect.cached(
        run(["prepare", locale], PREPARE_TIMEOUT).pipe(
          Effect.ensuring(Effect.sync(() => pending.delete(locale))),
        ),
      );
      pending.set(locale, preparation);
      return preparation;
    }, preparePermit.withPermits(1));

    const liveFiber = yield* FiberHandle.make<void>();
    let live: LiveTranscription | undefined;

    const runLive = (
      executable: string,
      { id, audio }: LiveTranscription,
      locale: string,
      onText: (text: DesktopAppleSpeechLiveText) => Effect.Effect<void>,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(executable, ["stream", locale], { env: hostEnvironment }),
          );
          let transcript: string | undefined;
          const send = Stream.fromQueue(audio).pipe(
            Stream.timeoutOrElse({
              duration: LIVE_IDLE_TIMEOUT,
              orElse: () => Stream.fail(new AppleSpeechHelperError({ reason: "idle" })),
            }),
            Stream.run(handle.stdin),
            // A helper that stops reading says why with its exit code.
            Effect.catchTags({ PlatformError: () => Effect.void }),
          );
          const read = handle.stdout.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.runForEach((line) =>
              decodeLiveLine(line).pipe(
                Effect.flatMap((output) => {
                  if (!("value" in output)) return onText({ id, ...output });
                  transcript = output.value;
                  return Effect.void;
                }),
              ),
            ),
          );
          // Sending can only fail this, by going idle: the helper's exit ends it.
          const [, stderr, exitCode] = yield* Effect.raceFirst(
            Effect.andThen(send, Effect.never),
            Effect.all(
              [read, handle.stderr.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
              { concurrency: "unbounded" },
            ),
          );
          if (Number(exitCode) === 0 && transcript !== undefined)
            return { ok: true, value: transcript } as const;
          yield* Effect.logWarning("Apple Speech live helper failed", { exitCode, stderr });
          return failed;
        }),
      ).pipe(
        Effect.timeoutOrElse({ duration: LIVE_TIMEOUT, orElse: () => Effect.succeed(failed) }),
        Effect.catch((cause) =>
          Effect.logWarning("Apple Speech live helper stopped", { cause }).pipe(Effect.as(failed)),
        ),
      );

    const startLive = Effect.fn("AppleSpeech.startLive")(function* (
      { id, locale }: { readonly id: string; readonly locale: string },
      onText: (text: DesktopAppleSpeechLiveText) => Effect.Effect<void>,
    ) {
      if (helper === undefined) return false;
      const session: LiveTranscription = {
        id,
        audio: yield* Queue.bounded<Uint8Array, Cause.Done>(1),
        result: yield* Deferred.make<DesktopAppleSpeechResult>(),
        bytes: 0,
        feeding: false,
      };
      live = session;
      // Replacing the fiber ends the previous transcription and its helper.
      yield* FiberHandle.run(
        liveFiber,
        runLive(helper, session, locale, onText).pipe(
          Effect.flatMap((result) => Deferred.succeed(session.result, result)),
          Effect.ensuring(
            Effect.gen(function* () {
              if (live === session) live = undefined;
              yield* Queue.shutdown(session.audio);
              yield* Deferred.succeed(session.result, failed);
            }),
          ),
          Effect.asVoid,
        ),
      );
      return true;
    });

    const cancelLive = Effect.fn("AppleSpeech.cancelLive")(function* (id: string) {
      if (live?.id === id) yield* FiberHandle.clear(liveFiber);
    });

    // No span per piece: they arrive twice a second.
    const feedLive = Effect.fnUntraced(function* (id: string, pcm: Uint8Array) {
      const session = live;
      if (session?.id !== id) return false;
      session.bytes += pcm.byteLength;
      if (
        session.feeding ||
        pcm.byteLength > MAX_LIVE_PIECE_BYTES ||
        pcm.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0 ||
        session.bytes > MAX_PCM_BYTES
      ) {
        yield* cancelLive(id);
        return false;
      }
      session.feeding = true;
      return yield* Queue.offer(session.audio, pcm).pipe(
        Effect.ensuring(Effect.sync(() => void (session.feeding = false))),
      );
    });

    const finishLive = Effect.fn("AppleSpeech.finishLive")(function* (id: string) {
      const session = live;
      if (session?.id !== id) return failed;
      yield* Queue.end(session.audio);
      return yield* Deferred.await(session.result);
    });

    return AppleSpeech.of({
      startLive,
      feedLive,
      finishLive,
      cancelLive,
      supportedLocales,
      prepare: Effect.fn("AppleSpeech.prepare")(function* (locale) {
        return yield* yield* getPendingPrepare(locale);
      }),
      transcribe: Effect.fn("AppleSpeech.transcribe")(function* (locale, pcm) {
        if (
          pcm.byteLength === 0 ||
          pcm.byteLength > MAX_PCM_BYTES ||
          pcm.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0
        )
          return failed;
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const file = yield* fileSystem.makeTempFileScoped({ suffix: ".wav" });
            yield* fileSystem.writeFile(file, encodeSpeechWav(pcm));
            return yield* run(["transcribe", locale, file], TRANSCRIBE_TIMEOUT);
          }),
        ).pipe(Effect.orElseSucceed(() => failed));
      }),
    });
  }),
);
