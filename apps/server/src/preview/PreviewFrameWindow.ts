const MAX_FRAMES_IN_FLIGHT = 6;
const STALE_AFTER_MS = 2_000;
/** Below this much recent image, jitter outweighs transfer time and says nothing of the link. */
const MEASURABLE_BYTES = 32 * 1024;

// A frame leaves when the link should be done carrying the last one, not when its ack is back,
// so none waits on the wire behind another and a long round trip does not cap the frame rate.
// The empty message sent ahead of a frame on an idle link returns in the link's latency; what a
// frame takes beyond that, or after the frame before it, is its transfer time.
export const makePreviewFrameWindow = () => {
  let lastAckAt = Number.NEGATIVE_INFINITY;
  let lastFrameAckAt = Number.NEGATIVE_INFINITY;
  let latency: number | null = null;
  let msPerByte: number | null = null;
  // Recent transfers, halved at each new one. Summed, a late ack and the early-looking one
  // behind it cancel out, and a tiny frame barely counts.
  let recentMs = 0;
  let recentBytes = 0;
  // When the link should be done with every frame sent so far, on this side's clock.
  let clearAt = Number.NEGATIVE_INFINITY;
  /** `bytes` is 0 for an empty message. */
  const inFlight: Array<{ readonly sentAt: number; readonly bytes: number }> = [];

  // Only an idle link's measure goes stale: while a message is unanswered, a long wait is what
  // that message costs.
  const forgetStale = (now: number) => {
    if (now - lastAckAt <= STALE_AFTER_MS) return;
    latency = null;
    msPerByte = null;
    recentMs = recentBytes = 0;
  };

  return {
    /** An idle link can be measured: send an empty message and report it before the frame. */
    idle: () => inFlight.length === 0,
    canSend: (now: number) => {
      if (inFlight.length === 0) {
        forgetStale(now);
        return true;
      }
      return (
        msPerByte !== null &&
        clearAt <= now &&
        inFlight.filter((sent) => sent.bytes > 0).length < MAX_FRAMES_IN_FLIGHT
      );
    },
    /** How long until `canSend` may change without an ack, or null when only an ack can. */
    clearsIn: (now: number) =>
      msPerByte !== null && inFlight.length > 0 && clearAt > now ? clearAt - now : null,
    sent: (now: number, bytes: number) => {
      inFlight.push({ sentAt: now, bytes });
      clearAt = Math.max(clearAt, now) + bytes * (msPerByte ?? 0);
    },
    /** Takes the viewer's ack of the oldest message; returns ms per byte once enough was sent. */
    acked: (now: number): number | null => {
      const acked = inFlight.shift();
      if (acked === undefined) return null;
      lastAckAt = now;
      if (acked.bytes === 0) {
        latency = now - acked.sentAt;
        return null;
      }
      const previousAckAt = lastFrameAckAt;
      lastFrameAckAt = now;
      if (latency === null) return null;
      const arrivedAt = now - latency;
      const transfer = Math.max(1, arrivedAt - Math.max(acked.sentAt, previousAckAt - latency));
      recentMs = recentMs / 2 + transfer;
      recentBytes = recentBytes / 2 + acked.bytes;
      msPerByte = recentMs / recentBytes;
      const waiting = inFlight.reduce((bytes, sent) => bytes + sent.bytes, 0);
      const next = inFlight.find((sent) => sent.bytes > 0);
      clearAt = next ? Math.max(arrivedAt, next.sentAt) + waiting * msPerByte : arrivedAt;
      return recentBytes >= MEASURABLE_BYTES ? msPerByte : null;
    },
  };
};
