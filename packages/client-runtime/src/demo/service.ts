import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as SynchronizedRef from "effect/SynchronizedRef";

import { ConnectionTransientError } from "../connection/model.ts";
import type { DemoLocale } from "./content.ts";
import type { DemoStore } from "./session.ts";

/** The demo's content and the handlers that answer it: an app no one tries it in never loads them. */
export const loadDemoSession = Effect.tryPromise({
  try: () =>
    import("./session.ts").then((module: typeof import("./session.ts") | undefined) => {
      // The web app's import resolves to nothing when its failure is about to reload the page.
      if (module === undefined) throw new Error("The demo did not load.");
      return module;
    }),
  catch: () =>
    new ConnectionTransientError({ reason: "transport", detail: "Could not load the demo." }),
});

/** The language of the demo content, read when the demo environment first connects. */
export const DemoContentLocale = Context.Reference<() => DemoLocale>(
  "@yunoo/client-runtime/demo/DemoContentLocale",
  { defaultValue: () => () => "en" },
);

/** The demo's state, shared by its sessions while the app runs. */
export class DemoEnvironment extends Context.Service<
  DemoEnvironment,
  {
    readonly store: Effect.Effect<DemoStore, ConnectionTransientError>;
    /** Forgets every change, so the next session starts the scenario again. */
    readonly reset: Effect.Effect<void>;
  }
>()("@yunoo/client-runtime/demo/service/DemoEnvironment") {}

export const layer = Layer.effect(
  DemoEnvironment,
  Effect.gen(function* () {
    const parent = yield* Effect.scope;
    const locale = yield* DemoContentLocale;
    const current = yield* SynchronizedRef.make(
      Option.none<{ readonly store: DemoStore; readonly scope: Scope.Closeable }>(),
    );
    const store = SynchronizedRef.modifyEffect(current, (existing) =>
      Option.match(existing, {
        onSome: (value) => Effect.succeed([value.store, existing] as const),
        onNone: Effect.fnUntraced(function* () {
          const { makeDemoStore } = yield* loadDemoSession;
          const scope = yield* Scope.fork(parent);
          const created = yield* makeDemoStore(locale()).pipe(Scope.provide(scope));
          return [created, Option.some({ store: created, scope })] as const;
        }),
      }),
    );
    const reset = SynchronizedRef.getAndSet(current, Option.none()).pipe(
      Effect.flatMap((previous) =>
        Option.match(previous, {
          onNone: () => Effect.void,
          onSome: ({ scope }) => Scope.close(scope, Exit.void),
        }),
      ),
    );
    return DemoEnvironment.of({ store, reset });
  }),
);
