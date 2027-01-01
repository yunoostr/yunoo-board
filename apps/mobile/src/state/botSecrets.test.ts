import { type BotSecretList, EnvironmentAuthorizationError } from "@yunoo/contracts";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

vi.mock("../connection/runtime", async () => {
  const { Layer } = await import("effect");
  const { Atom } = await import("effect/reactivity");
  return { connectionAtomRuntime: Atom.runtime(Layer.empty) };
});
vi.mock("./presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentIdsAtom: Atom.make([]),
    environmentPresentations: {
      presentationAtom: () => Atom.make(null),
      presentationsAtom: Atom.make(new Map()),
    },
  };
});

import { keysOfResult, keysWithoutList } from "./botSecrets";

type Known = Parameters<typeof keysWithoutList>[0];
const known = (
  phase: Known["connection"]["phase"],
  botSecrets: boolean | null,
  serverUpdateRequired = false,
) =>
  keysWithoutList({
    connection: { phase },
    entry: { serverUpdateRequired },
    serverConfig:
      botSecrets === null
        ? null
        : { environment: { capabilities: botSecrets ? { botSecrets } : {} } },
  } as Known);

it("asks for the keys only of a server that is there and keeps some", () => {
  expect(known("connected", true)).toBeNull();
  expect(known("connected", null)).toBe("loading");
  expect(known("connected", false)).toBe("outdated");
  // Its last list may no longer be true.
  expect(known("offline", true)).toBe("away");
  expect(known("offline", false)).toBe("away");
  expect(known("offline", null, true)).toBe("outdated");
});

it("does not take an unreadable list or a failure for an empty vault", () => {
  const list = (value: BotSecretList) => keysOfResult(AsyncResult.success(value));
  expect(list({ _tag: "ready", secrets: [] })).toEqual({ kind: "listed", secrets: [] });
  expect(list({ _tag: "unreadable" })).toEqual({ kind: "failed" });
  expect(keysOfResult(AsyncResult.initial(true))).toEqual({ kind: "loading" });
  expect(keysOfResult(AsyncResult.failure(Cause.fail(new Error("refused"))))).toEqual({
    kind: "failed",
  });
});

it("tells a phone that may not see the keys from a failure", () => {
  const error = new EnvironmentAuthorizationError({
    message: "Not allowed",
    requiredScope: "settings:write",
  });
  expect(keysOfResult(AsyncResult.failure(Cause.fail(error)))).toEqual({ kind: "denied" });
});
