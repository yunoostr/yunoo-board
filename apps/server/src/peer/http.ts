import {
  EnvironmentHttpApi,
  EnvironmentHttpForbiddenError,
  EnvironmentHttpInternalServerError,
  EnvironmentHttpUnauthorizedError,
} from "@yunoo/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { verifyRequestDpopProof } from "../auth/dpop.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as LinkRequesters from "../auth/LinkRequesters.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PeerClientPairing from "./PeerClientPairing.ts";
import { LINKED_ENVIRONMENTS_OFF } from "./PeerLinks.ts";

// The response is a credential.
const noStore = HttpEffect.appendPreResponseHandler((_request, response) =>
  Effect.succeed(
    HttpServerResponse.setHeaders(response, { "cache-control": "no-store", pragma: "no-cache" }),
  ),
);

/**
 * A link session is accepted on `/mcp` and here, nowhere else. This is a route and not an MCP
 * tool so that no agent's tool list can hold it: thread credentials never authenticate here.
 */
export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "peerLink",
  Effect.fnUntraced(function* (handlers) {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const issuer = yield* PeerClientPairing.PeerClientPairingIssuer;
    const requesters = yield* LinkRequesters.LinkRequesters;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const digest = yield* Digest.Digest;
    const settings = yield* ServerSettings.ServerSettingsService;

    /** The client session a request presents, refused to a browser before its credentials are read. */
    const presented = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
      // A browser never holds a link's token; refuse one before reading credentials, as `/mcp` does.
      if (request.headers.origin !== undefined) {
        return yield* new EnvironmentHttpForbiddenError({
          message: "This route does not accept browser requests.",
        });
      }
      return yield* auth.authenticateMcpClient(request).pipe(
        Effect.mapError((error) =>
          EnvironmentAuth.isServerAuthCredentialError(error)
            ? new EnvironmentHttpUnauthorizedError({
                message: "Only a linked environment's session is accepted here.",
              })
            : new EnvironmentHttpInternalServerError({
                message: "The session could not be checked.",
              }),
        ),
      );
    });

    return handlers
      .handle(
        "clientPairing",
        Effect.fn("environment.peerLink.clientPairing")(function* (args) {
          const request = yield* HttpServerRequest.HttpServerRequest;
          yield* noStore;
          const caller = yield* presented(request);
          return yield* issuer.issue(caller, args.payload).pipe(
            Effect.catchTags({
              PeerClientPairingRefused: (error) =>
                Effect.fail(new EnvironmentHttpForbiddenError({ message: error.message })),
            }),
            Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (cause) =>
              Effect.logError("Could not mint a client pairing for a linked environment.", {
                cause,
              }).pipe(
                Effect.andThen(
                  Effect.fail(
                    new EnvironmentHttpInternalServerError({
                      message: "The pairing could not be created.",
                    }),
                  ),
                ),
              ),
            ),
          );
        }),
      )
      .handle(
        "identity",
        Effect.fn("environment.peerLink.identity")(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          yield* noStore;
          const unrecorded = (cause: Error) =>
            Effect.logError("Could not record a linked environment's key.", { cause }).pipe(
              Effect.andThen(
                Effect.fail(
                  new EnvironmentHttpInternalServerError({
                    message: "The key could not be recorded.",
                  }),
                ),
              ),
            );
          const caller = yield* presented(request);
          const { linkedEnvironmentsEnabled } = yield* settings.getSettings.pipe(
            Effect.catch(unrecorded),
          );
          if (!caller.peerLink || !linkedEnvironmentsEnabled) {
            return yield* new EnvironmentHttpForbiddenError({
              message: caller.peerLink
                ? LINKED_ENVIRONMENTS_OFF
                : "Only a linked environment may prove a key here.",
            });
          }
          // For this address, this session's token and one use, so one seen elsewhere is worth nothing.
          const thumbprint = yield* verifyRequestDpopProof({
            request,
            expectedAccessToken: EnvironmentAuth.parseBearerToken(request)!,
          }).pipe(
            Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
            Effect.provideService(Digest.Digest, digest),
            Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, unrecorded),
            Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
              Effect.fail(
                new EnvironmentHttpUnauthorizedError({
                  message: `The proof was refused (${EnvironmentAuth.serverAuthDpopFailureReason(error) ?? "invalid"}).`,
                }),
              ),
            ),
          );
          const requesterId = yield* requesters
            .bind(caller.sessionId, thumbprint)
            .pipe(Effect.catch(unrecorded));
          if (requesterId === null) {
            return yield* new EnvironmentHttpForbiddenError({
              message: "This link has ended, or is already tied to another key.",
            });
          }
          return { requesterId };
        }),
      );
  }),
);
