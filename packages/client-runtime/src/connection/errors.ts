import type { EnvironmentAuthInvalidError, EnvironmentId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";
import type { RemoteEnvironmentAuthError } from "../authorization/remote.ts";
import { detailFromError, translatableDetail } from "../errors/translatable.ts";
import {
  ConnectionBlockedError,
  type ConnectionAttemptError,
  ConnectionTransientError,
  EndedSessionCause,
} from "./model.ts";

const isEndedSessionCause = Schema.is(EndedSessionCause);

export function profileMissingError(connectionId: string): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "configuration",
    ...translatableDetail(msg`Connection profile ${{ connectionId }} is unavailable.`),
    hop: "device",
  });
}

export function credentialMissingError(connectionId: string): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "authentication",
    ...translatableDetail(msg`Connection credential ${{ connectionId }} is unavailable.`),
    hop: "device",
  });
}

/** The host itself answered and refused this device's credential, which pairing again fixes. */
export function isHostCredentialRefusal(error: ConnectionAttemptError): boolean {
  return (
    error._tag === "ConnectionBlockedError" &&
    error.hop === "server" &&
    (error.reason === "authentication" || error.reason === "permission") &&
    error.failureCause !== "clock_skew"
  );
}

const ENDED_SESSION_DETAIL = {
  session_expired: msg("The environment session has expired."),
  session_revoked: msg("The environment session was revoked."),
};

export function endedSessionError(cause: EndedSessionCause, traceId?: string) {
  return new ConnectionBlockedError({
    reason: "authentication",
    ...translatableDetail(ENDED_SESSION_DETAIL[cause]),
    ...(traceId === undefined ? {} : { traceId }),
    hop: "server",
    failureCause: cause,
  });
}

/**
 * Why this device's session is over, when the server itself said so. Null for every other failure:
 * an outage, a proxy's own 401, a credential the server does not know, a missing permission.
 */
export function endedSessionCause(error: ConnectionAttemptError | null): EndedSessionCause | null {
  return error?._tag === "ConnectionBlockedError" &&
    error.reason === "authentication" &&
    error.hop === "server" &&
    isEndedSessionCause(error.failureCause)
    ? error.failureCause
    : null;
}

export function environmentMismatchError(input: {
  readonly expected: EnvironmentId;
  readonly actual: EnvironmentId;
}): ConnectionBlockedError {
  return new ConnectionBlockedError({
    reason: "configuration",
    ...translatableDetail(
      msg`This address now runs a different Yunoo install (${{ actual: input.actual }}, not ${{ expected: input.expected }}). Remove this connection and add it again.`,
    ),
  });
}

function mapEnvironmentAuthInvalidError(
  error: EnvironmentAuthInvalidError,
): ConnectionBlockedError {
  if (error.reason === "missing_credential") {
    return new ConnectionBlockedError({
      reason: "authentication",
      ...translatableDetail(msg("The environment did not receive credentials for this request.")),
      traceId: error.traceId,
      hop: "server",
      failureCause: "missing_credential",
    });
  }
  if (error.credentialFailureReason !== undefined) {
    return endedSessionError(error.credentialFailureReason, error.traceId);
  }
  return new ConnectionBlockedError({
    reason: "authentication",
    ...translatableDetail(msg("The environment credential is invalid.")),
    traceId: error.traceId,
    hop: "server",
  });
}

export function mapRemoteEnvironmentError(
  error: RemoteEnvironmentAuthError,
): ConnectionAttemptError {
  switch (error._tag) {
    case "EnvironmentAuthInvalidError":
      return mapEnvironmentAuthInvalidError(error);
    case "EnvironmentScopeRequiredError":
    case "EnvironmentOperationForbiddenError":
      return new ConnectionBlockedError({
        reason: "permission",
        ...translatableDetail(
          msg("The environment credential does not grant the required access."),
        ),
        traceId: error.traceId,
        hop: "server",
      });
    case "EnvironmentRequestInvalidError":
      return new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(msg("The environment rejected the authentication request.")),
        traceId: error.traceId,
        hop: "server",
      });
    case "EnvironmentResourceNotFoundError":
      return new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(msg("The environment endpoint could not be found.")),
        traceId: error.traceId,
        hop: "server",
      });
    case "RemoteEnvironmentAuthTimeoutError":
      return new ConnectionTransientError({
        reason: "timeout",
        ...detailFromError(error),
        hop: "server",
      });
    case "RemoteEnvironmentAuthFetchError":
      return new ConnectionTransientError({
        reason: "network",
        ...detailFromError(error),
        hop: "server",
      });
    case "EnvironmentInternalError":
      return new ConnectionTransientError({
        reason: "remote-unavailable",
        ...translatableDetail(msg("The environment could not authorize the connection.")),
        traceId: error.traceId,
        hop: "server",
      });
    case "RemoteEnvironmentAuthInvalidJsonError":
    case "RemoteEnvironmentAuthUndeclaredStatusError":
      return new ConnectionTransientError({
        reason: "remote-unavailable",
        ...detailFromError(error),
        hop: "server",
      });
  }
}
