import { type ComposioStatus, EnvironmentId } from "@yunoo/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";

import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createComposioEnvironmentAtoms } from "./composio.ts";
import { composioKeyRevision } from "./composioKeyRevision.ts";
import { runAtomCommand } from "./runtime.ts";

const environmentId = EnvironmentId.make("env-a");
const status = (keySavedAt: number): ComposioStatus => ({
  state: "checking",
  keySavedAt,
  linked: { apps: [], expired: 0 },
  callsThisMonth: 0,
});

/** An environment whose server sends these states, or that is not connected. */
const atomsOf = (states: ReadonlyArray<ComposioStatus> | null) =>
  createComposioEnvironmentAtoms(
    Atom.runtime(
      Layer.effect(
        EnvironmentRegistry,
        Effect.map(
          SubscriptionRef.make(
            states === null
              ? Option.none<RpcSession>()
              : Option.some({
                  client: {
                    "composio.status": () =>
                      Stream.concat(Stream.fromIterable(states), Stream.never),
                  },
                } as unknown as RpcSession),
          ),
          (session) =>
            ({
              run: (_id: EnvironmentId, effect: Effect.Effect<unknown>) =>
                Effect.provideService(effect, EnvironmentSupervisor, {
                  target: { environmentId, label: "atelier-linux" },
                  session,
                } as unknown as EnvironmentSupervisor["Service"]),
            }) as unknown as EnvironmentRegistry["Service"],
        ),
      ),
    ),
  );

it.effect("reads the apps again after a canceled save, whatever the server answers", () =>
  Effect.gen(function* () {
    for (const states of [[status(5), status(6)], null]) {
      const atoms = atomsOf(states);
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const run = (command: typeof atoms.keySavedAt) =>
        Effect.promise(() =>
          runAtomCommand(registry, command, { environmentId, input: {} }, { reportFailure: false }),
        );
      const revision = () => registry.get(composioKeyRevision(environmentId));

      const before = yield* run(atoms.keySavedAt);
      expect(revision()).toBe(0);
      const after = yield* run(atoms.keySavedAtAfterCancel);
      expect(revision()).toBe(1);
      for (const read of [before, after]) {
        if (states === null) expect(read._tag).toBe("Failure");
        else expect(read).toMatchObject({ _tag: "Success", value: 5 });
      }
    }
  }),
);
