import type { DesktopBridge, SpeechStreamText } from "@yunoo/contracts";

import { randomUUID } from "../lib/utils";

type AppleSpeechLiveBridge = NonNullable<NonNullable<DesktopBridge["appleSpeech"]>["live"]>;

/** How long the last words may take once the recording stops, before the whole recording is used. */
const FINISH_TIMEOUT_MS = 10_000;

/**
 * Transcribes with Apple Speech while recording. It only ever adds live text: any failure ends it
 * quietly and `finish` answers null, so the caller transcribes the recording it kept.
 */
export function openAppleSpeechLive(input: {
  readonly bridge: AppleSpeechLiveBridge;
  readonly locale: string;
  readonly signal: AbortSignal;
  readonly hasAudioConsent: () => boolean;
  readonly onText: (text: SpeechStreamText) => void;
}) {
  const { bridge, signal } = input;
  const id = randomUUID();
  const waiting: Float32Array<ArrayBuffer>[] = [];
  let ended = false;
  let sending: Promise<void> | undefined;

  const unsubscribe = bridge.onText(({ id: from, committed, tentative }) => {
    if (from === id && !ended) input.onText({ committed, tentative });
  });
  const end = () => {
    if (ended) return;
    ended = true;
    waiting.length = 0;
    unsubscribe();
    signal.removeEventListener("abort", cancel);
  };
  const cancel = () => {
    if (ended) return;
    end();
    void bridge.cancel({ id }).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });

  // One piece at a time: what the Mac has not taken yet waits here, where the recording already is.
  const send = async () => {
    // Ending empties `waiting`.
    for (let pcm = waiting.shift(); pcm; pcm = waiting.shift()) {
      if (!input.hasAudioConsent()) return cancel();
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      if (!(await bridge.feed({ id, pcm: bytes }))) return end();
    }
  };
  const start = async () => {
    if (!(await bridge.start({ id, locale: input.locale }))) end();
  };
  if (signal.aborted) cancel();

  return {
    /** The first piece starts it: the microphone prompt may stay open longer than the app waits. */
    listen: (pcm: Float32Array<ArrayBuffer>) => {
      if (ended) return;
      waiting.push(pcm);
      sending = (sending ?? start()).then(send).catch(cancel);
    },
    /** The transcript with its last words, or null when the recording must be transcribed instead. */
    finish: async (): Promise<string | null> => {
      // A recording that stopped before this opened was never sent here.
      if (!sending) cancel();
      if (!sending || ended) return null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finished = sending.then(async () => {
        if (ended) return null;
        const result = await bridge.finish({ id });
        return result.ok ? result.value : null;
      });
      const result = await Promise.race([
        finished.catch(() => null),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), FINISH_TIMEOUT_MS);
          signal.addEventListener("abort", () => resolve(null), { once: true });
        }),
      ]);
      clearTimeout(timer);
      if (result === null) cancel();
      else end();
      return result;
    },
  };
}
