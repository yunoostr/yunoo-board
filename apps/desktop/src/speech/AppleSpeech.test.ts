import { assert, describe, it } from "@effect/vitest";
import type { DesktopAppleSpeechLiveText } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Queue from "effect/Queue";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as NodeUtil from "node:util";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as AppleSpeech from "./AppleSpeech.ts";

const encoder = new TextEncoder();
const text = (value: string) => (value ? Stream.make(encoder.encode(value)) : Stream.empty);

type HelperOutput = {
  stdout?: string;
  stderr?: string;
  exitCode: number;
  exit?: Deferred.Deferred<void>;
};

function makeProcess(result: HelperOutput) {
  const exitCode = (result.exit ? Deferred.await(result.exit) : Effect.void).pipe(
    Effect.as(ChildProcessSpawner.ExitCode(result.exitCode)),
  );
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    stdout: text(result.stdout ?? ""),
    stderr: text(result.stderr ?? ""),
    all: Stream.empty,
    exitCode,
    exitStatus: Effect.map(exitCode, (code) => ({ _tag: "Exited", code })),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });
}

function setup(
  result: HelperOutput | ChildProcessSpawner.ChildProcessHandle,
  kernelRelease = "25.0.0",
) {
  const commands: Array<ReadonlyArray<string>> = [];
  const written: Uint8Array[] = [];
  const layer = AppleSpeech.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(HostProcess.KernelRelease, kernelRelease),
        Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
          platform: "darwin",
          isPackaged: true,
          resourcesPath: "/app/Resources",
          path: { join: (...parts: string[]) => parts.join("/") },
        } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
        FileSystem.layerNoop({
          exists: () => Effect.succeed(true),
          makeTempFileScoped: () => Effect.succeed("/tmp/recording.wav"),
          writeFile: (_path, data) => Effect.sync(() => void written.push(data)),
        }),
        Layer.succeed(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) => {
            const { command: executable, args } = command as unknown as {
              command: string;
              args: ReadonlyArray<string>;
            };
            commands.push([executable, ...args]);
            return Effect.succeed("pid" in result ? result : makeProcess(result));
          }),
        ),
      ),
    ),
  );
  return { commands, written, layer };
}

describe("AppleSpeech", () => {
  it.effect.each([
    [
      { stdout: '{"value":"en-US"}', exitCode: 0 },
      { ok: true, value: "en-US" },
    ],
    [
      { stderr: "Locale not supported: xx\n", exitCode: 2 },
      { ok: false, code: "unsupported-locale" },
    ],
  ] as const)("maps helper output %j to %j", ([output, expected]) => {
    const { layer, commands } = setup(output);
    return Effect.gen(function* () {
      const speech = yield* AppleSpeech.AppleSpeech;
      assert.deepEqual(yield* speech.prepare("en-US"), expected);
      assert.deepEqual(commands, [
        ["/app/Resources/apple-speech/yunoo-apple-speech", "prepare", "en-US"],
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect.each([
    ["25.0.0", 0, ["en-US", "fr-FR"], 1],
    ["24.6.0", 0, [], 0],
  ] as const)(
    "on Darwin %s resolves locales on helper exit %i to %j with %i probe(s) across two calls",
    ([release, exitCode, expected, probes]) => {
      const { layer, commands } = setup({ stdout: '{"value":"en-US,fr-FR"}', exitCode }, release);
      return Effect.gen(function* () {
        const speech = yield* AppleSpeech.AppleSpeech;
        assert.deepEqual(yield* speech.supportedLocales, expected);
        assert.deepEqual(yield* speech.supportedLocales, expected);
        assert.lengthOf(commands, probes);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("transcribes Float32 PCM through a 16-bit WAV file", () => {
    const { layer, commands, written } = setup({ stdout: '{"value":"hello"}', exitCode: 0 });
    // An unaligned Buffer view: Buffer.slice and subarray do not copy.
    const pcm = new Uint8Array(17);
    new DataView(pcm.buffer).setFloat32(1, 0, true);
    new DataView(pcm.buffer).setFloat32(5, 1, true);
    new DataView(pcm.buffer).setFloat32(9, -1, true);
    new DataView(pcm.buffer).setFloat32(13, 2, true);
    return Effect.gen(function* () {
      const result = yield* (yield* AppleSpeech.AppleSpeech).transcribe(
        "en-US",
        Buffer.from(pcm.buffer).subarray(1),
      );
      assert.deepEqual(result, { ok: true, value: "hello" });
      assert.deepEqual(commands, [
        [
          "/app/Resources/apple-speech/yunoo-apple-speech",
          "transcribe",
          "en-US",
          "/tmp/recording.wav",
        ],
      ]);
      const wav = new DataView(written[0]!.buffer);
      assert.equal(new TextDecoder().decode(written[0]!.subarray(0, 4)), "RIFF");
      assert.equal(wav.getUint16(20, true), 1);
      assert.equal(wav.getUint32(24, true), 16_000);
      assert.equal(wav.getUint16(34, true), 16);
      assert.equal(wav.getUint32(40, true), 8);
      assert.deepEqual(
        [0, 1, 2, 3].map((index) => wav.getInt16(44 + index * 2, true)),
        [0, 32767, -32767, 32767],
      );
    }).pipe(Effect.provide(layer));
  });
});

/** A helper the test drives: it reads a piece only when told to, and prints what it is given. */
const makeLiveHelper = Effect.gen(function* () {
  const lines = yield* Queue.unbounded<string, Cause.Done>();
  const exit = yield* Deferred.make<number>();
  const reads = yield* Queue.unbounded<void>();
  const heard: number[] = [];
  let inputClosed = false;
  const handle = ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    stdout: Stream.fromQueue(lines).pipe(Stream.encodeText),
    stderr: Stream.empty,
    all: Stream.empty,
    exitCode: Deferred.await(exit).pipe(Effect.map(ChildProcessSpawner.ExitCode)),
    exitStatus: Deferred.await(exit).pipe(
      Effect.map((code) => ({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(code) })),
    ),
    isRunning: Effect.succeed(true),
    kill: () => Effect.void,
    stdin: Sink.forEach((piece: Uint8Array) =>
      Queue.take(reads).pipe(Effect.andThen(Effect.sync(() => void heard.push(piece[0]!)))),
    ).pipe(Sink.map(() => void (inputClosed = true))),
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });
  return {
    handle,
    heard,
    inputClosed: () => inputClosed,
    read: Queue.offer(reads, undefined),
    print: (line: object | string) =>
      Queue.offer(lines, `${typeof line === "string" ? line : JSON.stringify(line)}\n`),
    exit: (code: number) =>
      Queue.end(lines).pipe(Effect.andThen(Deferred.succeed(exit, code)), Effect.asVoid),
  };
});

const piece = (first: number) => new Uint8Array([first, 0, 0, 0]);
const failed = { ok: false, code: "failed" } as const;
const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 100 }));

describe("AppleSpeech live", () => {
  const live = <A, E>(
    test: (
      helper: Effect.Success<typeof makeLiveHelper>,
      speech: AppleSpeech.AppleSpeech["Service"],
      texts: DesktopAppleSpeechLiveText[],
    ) => Effect.Effect<A, E>,
  ) =>
    Effect.gen(function* () {
      const helper = yield* makeLiveHelper;
      const { layer, commands } = setup(helper.handle);
      yield* Effect.gen(function* () {
        const speech = yield* AppleSpeech.AppleSpeech;
        const texts: DesktopAppleSpeechLiveText[] = [];
        assert.isTrue(
          yield* speech.startLive({ id: "one", locale: "fr-FR" }, (text) =>
            Effect.sync(() => void texts.push(text)),
          ),
        );
        yield* settle;
        assert.deepEqual(commands, [
          ["/app/Resources/apple-speech/yunoo-apple-speech", "stream", "fr-FR"],
        ]);
        yield* test(helper, speech, texts);
      }).pipe(Effect.provide(layer));
    });

  it.effect("relays growing text, and waits for the last words after the audio ends", () =>
    live((helper, speech, texts) =>
      Effect.gen(function* () {
        yield* helper.read;
        assert.isTrue(yield* speech.feedLive("one", piece(1)));
        yield* helper.print({ committed: "", tentative: "bon" });
        yield* helper.print({ committed: "Bonjour", tentative: "" });
        yield* settle;
        assert.deepEqual(texts, [
          { id: "one", committed: "", tentative: "bon" },
          { id: "one", committed: "Bonjour", tentative: "" },
        ]);

        const finishing = yield* Effect.forkChild(speech.finishLive("one"));
        yield* settle;
        assert.isTrue(helper.inputClosed());
        assert.isUndefined(finishing.pollUnsafe());
        yield* helper.print({ value: "Bonjour à tous" });
        yield* helper.exit(0);
        assert.deepEqual(yield* Fiber.join(finishing), { ok: true, value: "Bonjour à tous" });
        assert.deepEqual(helper.heard, [1]);
        assert.isFalse(yield* speech.feedLive("one", piece(2)));
      }),
    ),
  );

  it.effect("makes the page wait while the helper reads, and ends it if it does not", () =>
    live((helper, speech) =>
      Effect.gen(function* () {
        const feed = (first: number) =>
          Effect.forkChild(speech.feedLive("one", piece(first))).pipe(Effect.tap(settle));
        let sent = 1;
        let waiting = yield* feed(sent);
        while (waiting.pollUnsafe() !== undefined && sent < 10) waiting = yield* feed(++sent);
        assert.isBelow(sent, 5);
        yield* helper.read;
        assert.isTrue(yield* Fiber.join(waiting));

        waiting = yield* feed(++sent);
        assert.isUndefined(waiting.pollUnsafe());
        // A page that does not wait its turn is not queued.
        assert.isFalse(yield* speech.feedLive("one", piece(++sent)));
        assert.isFalse(yield* Fiber.join(waiting));
        assert.deepEqual(yield* speech.finishLive("one"), failed);
      }),
    ),
  );

  it.effect.each(["crash", "unreadable line", "silence", "cancel", "another start"] as const)(
    "ends after %s, without a transcript",
    (end) =>
      live((helper, speech) =>
        Effect.gen(function* () {
          yield* helper.read;
          yield* speech.feedLive("one", piece(1));
          yield* speech.cancelLive("other");
          yield* helper.read;
          assert.isTrue(yield* speech.feedLive("one", piece(2)));
          yield* settle;
          if (end === "crash") yield* helper.exit(1);
          if (end === "unreadable line") yield* helper.print("Bonjour");
          if (end === "silence") yield* TestClock.adjust("11 seconds");
          if (end === "cancel") yield* speech.cancelLive("one");
          if (end === "another start")
            yield* speech.startLive({ id: "two", locale: "fr-FR" }, () => Effect.void);
          yield* settle;
          assert.isFalse(yield* speech.feedLive("one", piece(3)));
          assert.deepEqual(yield* speech.finishLive("one"), failed);
        }),
      ),
  );

  it.effect("does not start without the helper", () => {
    const { layer, commands } = setup({ exitCode: 0 }, "24.6.0");
    return Effect.gen(function* () {
      const speech = yield* AppleSpeech.AppleSpeech;
      assert.isFalse(yield* speech.startLive({ id: "one", locale: "fr-FR" }, () => Effect.void));
      assert.lengthOf(commands, 0);
    }).pipe(Effect.provide(layer));
  });

  it.effect.each(["whole", "live"] as const)(
    "keeps what was said out of the log when the %s output is unreadable",
    (mode) => {
      const spoken = "rendez-vous secret";
      const { layer } = setup({ stdout: `{"value":["${spoken}"]}\n`, exitCode: 0 });
      const logged: string[] = [];
      const logger = Logger.make(({ message, cause }) => {
        logged.push(NodeUtil.inspect([message, cause], { depth: Infinity }));
      });
      return Effect.gen(function* () {
        const speech = yield* AppleSpeech.AppleSpeech;
        if (mode === "whole") {
          assert.deepEqual(yield* speech.transcribe("fr-FR", piece(1)), failed);
        } else {
          yield* speech.startLive({ id: "one", locale: "fr-FR" }, () => Effect.void);
          assert.deepEqual(yield* speech.finishLive("one"), failed);
        }
        assert.lengthOf(logged, 1);
        assert.include(logged[0], "unreadable-output");
        assert.notInclude(logged[0], spoken);
      }).pipe(Effect.provide(Layer.merge(layer, Logger.layer([logger]))));
    },
  );
});
