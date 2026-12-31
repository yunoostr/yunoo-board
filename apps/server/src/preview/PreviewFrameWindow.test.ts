import { expect, it } from "@effect/vitest";

import { makePreviewFrameWindow } from "./PreviewFrameWindow.ts";

const FRAME_INTERVAL_MS = 33;
const FRAME_BYTES = 100_000;

interface Link {
  readonly latencyMs: number;
  readonly transferMs: number;
  /** Every nth ack arrives this much later. */
  readonly lateAck?: { readonly every: number; readonly ms: number };
}

// Offers a frame every 33 ms to a link that takes `transferMs` to carry each one and
// `latencyMs` to return its ack, the way the stream route does: send when the window allows,
// with an empty message ahead on an idle link, otherwise keep only the newest frame.
const makeLink = (link: Link) => {
  const window = makePreviewFrameWindow();
  const acks: Array<{ readonly at: number; readonly image: boolean }> = [];
  let linkFreeAt = 0;
  let waiting = false;
  let now = 0;
  let sent = 0;
  let acked = 0;
  const write = (probe: boolean) => {
    window.sent(now, probe ? 0 : FRAME_BYTES);
    linkFreeAt = Math.max(linkFreeAt, now) + (probe ? 0 : link.transferMs);
    acked += 1;
    const late = link.lateAck && acked % link.lateAck.every === 0 ? link.lateAck.ms : 0;
    acks.push({
      at: Math.max(acks.at(-1)?.at ?? 0, linkFreeAt + link.latencyMs + late),
      image: !probe,
    });
  };
  const send = () => {
    sent += 1;
    if (window.idle()) write(true);
    write(false);
  };
  const deliverAcks = () => {
    while (acks.length > 0 && acks[0]!.at <= now) {
      acks.shift();
      window.acked(now);
    }
  };
  return {
    // `replyBacklog` is the longest a reply written at any moment would have waited behind
    // images, in frames; a link that never queues one behind another keeps it near 1.
    stream: (ms: number) => {
      const until = now + ms;
      const sentBefore = sent;
      let mostInFlight = 0;
      let replyBacklog = 0;
      for (; now < until; now += 1) {
        deliverAcks();
        if (now % FRAME_INTERVAL_MS === 0) waiting = true;
        if (waiting && window.canSend(now)) {
          waiting = false;
          send();
        }
        mostInFlight = Math.max(mostInFlight, acks.filter((ack) => ack.image).length);
        const serializedAt = linkFreeAt;
        replyBacklog = Math.max(
          replyBacklog,
          serializedAt > now ? (serializedAt - now) / link.transferMs : 0,
        );
      }
      return { sent: sent - sentBefore, mostInFlight, replyBacklog };
    },
    idle: (ms: number) => {
      waiting = false;
      const until = now + ms;
      for (; now < until || now % FRAME_INTERVAL_MS !== 0; now += 1) deliverAcks();
    },
    change: (next: Link) => {
      link = next;
    },
  };
};

it("a fast link with a long round trip carries every frame instead of one per round trip", () => {
  const link = makeLink({ latencyMs: 200, transferMs: 2 });
  link.stream(1_000);
  // One frame per 202 ms round trip would be 50 frames; the page offers 303.
  expect(link.stream(10_000).sent).toBeGreaterThan(290);
});

it("a slow link is kept busy without one frame waiting behind another", () => {
  const link = makeLink({ latencyMs: 80, transferMs: 75 });
  link.stream(3_000);
  const streamed = link.stream(60_000);
  // One frame per 155 ms round trip would be 387; the link can carry 800.
  expect(streamed.sent).toBeGreaterThan(700);
  expect(streamed.replyBacklog).toBeLessThan(1.2);
  link.idle(10_000);
  expect(link.stream(60_000).replyBacklog).toBeLessThan(1.2);
});

it("acks that come back late now and then do not build a queue", () => {
  const link = makeLink({ latencyMs: 80, transferMs: 75, lateAck: { every: 4, ms: 60 } });
  link.stream(3_000);
  const streamed = link.stream(60_000);
  expect(streamed.sent).toBeGreaterThan(387);
  expect(streamed.replyBacklog).toBeLessThan(2);
});

it("a link that gets slower stops queueing frames once its acks say so", () => {
  const link = makeLink({ latencyMs: 80, transferMs: 2 });
  expect(link.stream(3_000).mostInFlight).toBeGreaterThan(2);
  link.change({ latencyMs: 80, transferMs: 320 });
  // Frames already sent queue; their late acks end it.
  link.stream(5_000);
  expect(link.stream(120_000).replyBacklog).toBeLessThan(1.2);
});

it("reports what the link costs only once enough image crossed it", () => {
  const window = makePreviewFrameWindow();
  const cross = (bytes: number, at: number, transferMs: number) => {
    window.sent(at, 0);
    window.sent(at, bytes);
    window.acked(at + 80);
    return window.acked(at + 80 + transferMs);
  };
  expect(cross(2_000, 0, 20)).toBeNull();
  expect(cross(200_000, 500, 100)).toBeCloseTo(100 / 200_000, 4);
});

it("measures a link that takes longer over one image than an idle link's measure lasts", () => {
  const window = makePreviewFrameWindow();
  window.sent(0, 0);
  window.sent(0, 300_000);
  window.acked(80);
  // A newer image asks for its turn while the first is still crossing.
  expect(window.canSend(2_150)).toBe(false);
  expect(window.acked(2_300)).toBeCloseTo(2_220 / 300_000, 4);

  const link = makeLink({ latencyMs: 80, transferMs: 2_500 });
  link.stream(10_000);
  expect(link.stream(60_000).replyBacklog).toBeLessThan(1.2);
});
