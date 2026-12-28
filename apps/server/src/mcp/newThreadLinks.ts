// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import {
  type OrchestratorMcpCreateThreadRequest,
  OrchestratorMcpFailure,
  ThreadId,
} from "@yunoo/contracts";
import { findThreadQueueLoop } from "@yunoo/shared/threadQueue";
import * as Effect from "effect/Effect";

const refused = (message: string) =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: `${message} No thread was created.`,
  });

/** The same for every new try of one call, so its threads meet in one group. */
export const newThreadGroupId = (parts: ReadonlyArray<string>) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/**
 * Reads the `key` and `after` of a call's threads: what each waits for, and an `order` that creates
 * each after those it waits for. Refuses a key used twice, a thread that waits without a prompt to
 * start with, and threads that would wait for each other.
 */
export const newThreadLinks = Effect.fn("mcp.newThreadLinks")(function* (input: {
  readonly threads: ReadonlyArray<
    Pick<OrchestratorMcpCreateThreadRequest, "key" | "after" | "prompt">
  >;
  readonly threadIdOf: (index: number) => ThreadId;
}) {
  const indexOf = new Map(input.threads.map((_, index) => [input.threadIdOf(index), index]));
  const byKey = new Map<string, ThreadId>();
  for (const [index, { key }] of input.threads.entries()) {
    if (key === undefined) continue;
    if (byKey.has(key)) return yield* refused(`Two threads have the key "${key}".`);
    byKey.set(key, input.threadIdOf(index));
  }
  const links = input.threads.map(({ after = [] }) => {
    const waitsFor = [...new Set(after.map((name) => byKey.get(name) ?? ThreadId.make(name)))];
    // The caller checks that those this call does not create exist.
    return { waitsFor, existing: waitsFor.filter((threadId) => !indexOf.has(threadId)) };
  });
  const waitsOf = (threadId: ThreadId) => links[indexOf.get(threadId) ?? -1]?.waitsFor ?? [];
  for (const [threadId, index] of indexOf) {
    if (waitsOf(threadId).length > 0 && input.threads[index]!.prompt === undefined)
      return yield* refused(`Thread ${index + 1}: a thread with \`after\` needs a prompt.`);
    const loop = findThreadQueueLoop(threadId, waitsOf(threadId), waitsOf);
    if (loop === null) continue;
    const names = loop.map((next) => `"${input.threads[indexOf.get(next)!]!.key ?? next}"`);
    return yield* refused(
      names.length === 1
        ? `Thread ${names[0]} cannot wait for itself.`
        : `These threads would wait for each other: ${[...names, names[0]].join(" → ")}.`,
    );
  }
  const order = new Set<number>();
  const place = (index: number) => {
    if (order.has(index)) return;
    for (const threadId of links[index]!.waitsFor) {
      const awaited = indexOf.get(threadId);
      if (awaited !== undefined) place(awaited);
    }
    order.add(index);
  };
  links.forEach((_, index) => place(index));
  return { links, order: [...order] };
});
