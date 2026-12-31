import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  LINEAR_LOOKUP_LIMIT,
  type LinearLookupInput,
  type LinearReference,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";

import { AVAILABLE_CONNECTION_STATE, BearerConnectionTarget } from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createLinearWorkspaceEnvironmentAtoms } from "./linearWorkspace.ts";

const ENVIRONMENT_ID = EnvironmentId.make("linear-environment");

const issue = (key: string, workspace = "acme"): LinearReference => ({
  workspace,
  type: "issue",
  key,
});

const makeHarness = Effect.fnUntraced(function* () {
  const calls: string[][] = [];
  const titles = new Map([
    ["acme/ENG-1", "First"],
    ["other/ENG-1", "Same number, other workspace"],
  ]);
  const session = yield* SubscriptionRef.make(
    Option.some({
      client: {
        [WS_METHODS.linearLookup]: ({ references }: LinearLookupInput) =>
          Effect.sync(() => {
            const keys = references.map(({ workspace, key }) => `${workspace}/${key}`);
            calls.push(keys);
            return {
              connected: true,
              entries: keys.map((key) => {
                const title = titles.get(key);
                return title === undefined
                  ? null
                  : { title, status: null, person: null, project: null };
              }),
            };
          }),
      },
    } as unknown as RpcSession),
  );
  const state = yield* SubscriptionRef.make({
    ...AVAILABLE_CONNECTION_STATE,
    phase: "connected" as const,
  });
  const supervisor = {
    target: new BearerConnectionTarget({
      environmentId: ENVIRONMENT_ID,
      label: "Test",
      connectionId: "test",
    }),
    session,
    state,
  } as EnvironmentSupervisor.EnvironmentSupervisor["Service"];
  const environmentRegistry = {
    run: (_environmentId, effect) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
  } as EnvironmentRegistry.EnvironmentRegistry["Service"];
  const clock = yield* Clock.Clock;
  const atoms = createLinearWorkspaceEnvironmentAtoms(
    Atom.runtime(
      Layer.merge(
        Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry),
        Layer.succeed(Clock.Clock, clock),
      ),
    ),
  );
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  const read = (reference: LinearReference) =>
    AtomRegistry.getResult(
      registry,
      atoms.reference({ environmentId: ENVIRONMENT_ID, input: reference }),
      { suspendOnWaiting: true },
    );
  return { calls, read };
});

describe("Linear link names", () => {
  it.effect("asks once for every badge on screen, and gives each its own name", () =>
    Effect.gen(function* () {
      const { calls, read } = yield* makeHarness();
      const answers = yield* Effect.all(
        [
          read(issue("ENG-1")),
          read(issue("ENG-9")),
          read(issue("ENG-1", "other")),
          read(issue("ENG-1")),
        ],
        { concurrency: "unbounded" },
      );
      expect(calls).toEqual([["acme/ENG-1", "acme/ENG-9", "other/ENG-1"]]);
      expect(answers.map((answer) => answer.summary?.title ?? null)).toEqual([
        "First",
        null,
        "Same number, other workspace",
        "First",
      ]);
      expect(answers.every((answer) => answer.connected)).toBe(true);
      yield* read(issue("ENG-1"));
      expect(calls).toHaveLength(1);
    }),
  );

  it.effect("splits what one call may not hold", () =>
    Effect.gen(function* () {
      const { calls, read } = yield* makeHarness();
      const count = LINEAR_LOOKUP_LIMIT + 5;
      yield* Effect.all(
        Array.from({ length: count }, (_, index) => read(issue(`ENG-${index + 1}`))),
        { concurrency: "unbounded" },
      );
      expect(calls.every((keys) => keys.length <= LINEAR_LOOKUP_LIMIT)).toBe(true);
      expect(calls).toHaveLength(2);
      expect(new Set(calls.flat()).size).toBe(count);
    }),
  );
});
