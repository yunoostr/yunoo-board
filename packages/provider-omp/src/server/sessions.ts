import { AcpRegistryOperationError } from "@yunoo/contracts";
import { listAcpSessionPage, withAcpListTimeout } from "@yunoo/provider-acp-registry/server/probe";
import * as AcpSessionRuntime from "@yunoo/provider-acp/server/AcpSessionRuntime";
import type { ProviderInstance } from "@yunoo/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { OmpSettings } from "../settings.ts";
import { ompAcpArgs } from "./adapter.ts";

/**
 * One page of the sessions `omp` keeps for `cwd`, read with a short-lived `omp acp` that opens no
 * session and runs no tool, so it asks for approval and loads no extension, like the other passive
 * probes. A fresh process per call keeps the list current with what `omp` in a terminal wrote.
 */
export const listOmpSessions = Effect.fn("OmpSessions.list")(
  function* (input: {
    readonly settings: OmpSettings;
    readonly environment: NodeJS.ProcessEnv;
    readonly cwd: string;
    readonly cursor?: string;
  }) {
    const context = yield* Layer.build(
      AcpSessionRuntime.layer({
        spawn: {
          command: input.settings.binaryPath,
          args: [...ompAcpArgs(input.settings.launchArgs, "always-ask"), "--no-extensions"],
          cwd: input.cwd,
          env: input.environment,
        },
        cwd: input.cwd,
        clientCapabilities: {
          auth: { terminal: false },
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: { name: "yunoo-session-manager", version: "0.0.0" },
        authenticateOnAuthRequired: false,
      }),
    );
    const runtime = yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
      Effect.provide(context),
    );
    return yield* listAcpSessionPage(runtime, input.cursor);
  },
  (effect) => effect.pipe(Effect.scoped, withAcpListTimeout),
);

const unsupported = (reason: AcpRegistryOperationError["reason"], message: string) =>
  Effect.fail(new AcpRegistryOperationError({ reason, message }));

/** omp lists sessions; it has no ACP sign-out, session delete or provider settings to manage. */
export const OMP_SESSION_MANAGEMENT_UNSUPPORTED: Omit<
  NonNullable<ProviderInstance["acpSessionManagement"]>,
  "listSessions"
> = {
  logout: () => unsupported("logout_unsupported", "OhMyPi signs in with `omp login`."),
  deleteSession: () =>
    unsupported("session_delete_unsupported", "OhMyPi does not advertise session deletion."),
  listProviders: () =>
    unsupported("providers_unsupported", "OhMyPi does not advertise provider configuration."),
  setProvider: () =>
    unsupported("providers_unsupported", "OhMyPi does not advertise provider configuration."),
  disableProvider: () =>
    unsupported("providers_unsupported", "OhMyPi does not advertise provider configuration."),
};
