import { EnvironmentAuthInvalidError, EnvironmentScopeRequiredError } from "@yunoo/contracts";
import { describe, expect, it } from "@effect/vitest";

import { presentConnectionDiagnosis } from "./diagnosis.ts";
import { mapRemoteEnvironmentError } from "./errors.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  type ConnectionAttemptError,
  type SupervisorConnectionState,
} from "./model.ts";

const backoff = (lastFailure: ConnectionAttemptError): SupervisorConnectionState => ({
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "backoff",
  attempt: 3,
  lastFailure,
  retryAt: Date.UTC(2026, 9, 19, 12, 0, 30),
});

const diagnose = (failure: ConnectionAttemptError) =>
  presentConnectionDiagnosis({ hostLabel: "Mac mini", state: backoff(failure) });

const authInvalid = (
  fields: Partial<ConstructorParameters<typeof EnvironmentAuthInvalidError>[0]>,
) =>
  mapRemoteEnvironmentError(
    new EnvironmentAuthInvalidError({
      code: "auth_invalid",
      reason: "invalid_credential",
      traceId: "trace",
      ...fields,
    }),
  );

describe("presentConnectionDiagnosis", () => {
  it("explains expired, revoked, missing, and forbidden access instead of generic refusal", () => {
    const expired = diagnose(authInvalid({ credentialFailureReason: "session_expired" }));
    expect(expired?.headline).toBe("This device's session on Mac mini expired");
    expect(expired?.hops.map((hop) => `${hop.hop}:${hop.result}`)).toEqual([
      "device:ok",
      "server:failed",
    ]);
    expect(expired?.facts).toContainEqual(["Cause", "session_expired"]);

    const revoked = diagnose(authInvalid({ credentialFailureReason: "session_revoked" }));
    expect(revoked?.headline).toBe("This device's access to Mac mini was revoked");

    const missing = diagnose(authInvalid({ reason: "missing_credential" }));
    expect(missing?.headline).toBe("yunoo on Mac mini did not receive this device's sign-in");
    expect(missing?.steps.join(" ")).toContain("Authorization header");

    const forbidden = diagnose(
      mapRemoteEnvironmentError(
        new EnvironmentScopeRequiredError({
          code: "insufficient_scope",
          requiredScope: "orchestration:read",
          traceId: "trace-scope",
        }),
      ),
    );
    expect(forbidden?.headline).toBe("This device does not have permission to access Mac mini");
    expect(forbidden?.steps.join(" ")).toContain("permissions");

    const legacy = diagnose(authInvalid({}));
    expect(legacy?.headline).toBe("yunoo on Mac mini did not accept this device");
    expect(legacy?.steps.join(" ")).toContain("expired or was revoked");
  });
});
