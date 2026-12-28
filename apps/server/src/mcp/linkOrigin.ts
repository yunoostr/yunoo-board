import {
  linkOriginIsFenced,
  OrchestratorMcpFailure,
  type OrchestrationV2LinkOrigin,
  type OrchestrationV2ThreadShell,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import type { McpClientCaller } from "./McpInvocationContext.ts";
import { assertFullAccess, type Caller } from "./threadAccess.ts";

/**
 * Below full access, work a link starts here (all of it carries that session in `linkOrigin`)
 * may change only work from the same link: not the user's threads, projects or settings, nor
 * this environment's links. Reads are not fenced. It is a routing rule for yunoo's tools; agents
 * still run as this environment's user, so a full-access link is not fenced at all.
 */

/** The link a caller acts for: its own session, or the link that started its thread. */
export const callerLinkOrigin = (
  caller: Pick<Caller, "scope" | "caller">,
): OrchestrationV2LinkOrigin | undefined =>
  caller.caller?.linkOrigin ??
  (caller.scope.client?.linked === true
    ? {
        sessionId: caller.scope.client.sessionId,
        label: caller.scope.client.label,
        access: caller.scope.client.access,
      }
    : undefined);

/** The link that fences a caller, if any: one paired below full access. */
export const fencingLinkOrigin = (caller: Pick<Caller, "scope" | "caller">) => {
  const origin = callerLinkOrigin(caller);
  return origin !== undefined && linkOriginIsFenced(origin) ? origin : undefined;
};

const outsideLinkMessage = (origin: OrchestrationV2LinkOrigin, message: string) =>
  `This work was started from ${origin.label} through a linked environment, so ${message} A link paired with full access is not limited this way.`;

const outsideLink = (origin: OrchestrationV2LinkOrigin, message: string) =>
  new OrchestratorMcpFailure({
    code: "capability_denied",
    message: outsideLinkMessage(origin, message),
  });

/** Whether `target` was started over the client's link, or one made before it with the same key. */
const startedOverItsLinks = (
  client: McpClientCaller | undefined,
  target: Pick<OrchestrationV2ThreadShell, "linkOrigin">,
) =>
  target.linkOrigin !== undefined &&
  client?.provenSessions?.includes(target.linkOrigin.sessionId) === true;

/** A thread a fenced caller may change: one its own link started. */
export const assertSameLink = (
  caller: Pick<Caller, "scope" | "caller">,
  target: Pick<OrchestrationV2ThreadShell, "id" | "linkOrigin">,
) => {
  const origin = fencingLinkOrigin(caller);
  return origin === undefined || target.linkOrigin?.sessionId === origin.sessionId
    ? Effect.void
    : Effect.fail(outsideLink(origin, `it may change only threads that link started.`));
};

/**
 * Whether the calling workflow engine opened `target` for a step of its own, over this link or one
 * made before it with the same key. Its link's fence and access then stop deciding what it may end.
 */
export const isOwnStep = (
  client: McpClientCaller | undefined,
  target: Pick<OrchestrationV2ThreadShell, "linkOrigin" | "workflowRun">,
) =>
  client?.workflowEngine === true &&
  target.workflowRun !== undefined &&
  startedOverItsLinks(client, target);

/**
 * Whether an agent there may stop `target` as its link's work: a link made again with the same key
 * keeps this one right over what the earlier ones started. Its modes still limit it.
 */
export const isOwnLinksWork = (
  client: McpClientCaller | undefined,
  target: Pick<OrchestrationV2ThreadShell, "linkOrigin">,
) => client?.workflowEngine !== true && startedOverItsLinks(client, target);

/**
 * Whether the calling thread there gave `target` its work as a delegated task, over this link or one
 * made before it with the same key. It may then stop it over a link with less access, within its
 * own modes.
 */
export const isOwnTask = (
  client: McpClientCaller | undefined,
  target: Pick<OrchestrationV2ThreadShell, "linkOrigin" | "delegatedFrom">,
) =>
  client?.senderThread !== undefined &&
  target.delegatedFrom?.environmentId === client.senderThread.environmentId &&
  target.delegatedFrom.threadId === client.senderThread.threadId &&
  startedOverItsLinks(client, target);

/** Fenced work never changes what the environment already has: projects, settings, scheduled runs. */
export const assertNotLinked = (caller: Pick<Caller, "scope" | "caller">, what: string) => {
  const origin = fencingLinkOrigin(caller);
  return origin === undefined
    ? Effect.void
    : Effect.fail(outsideLink(origin, `it cannot ${what}.`));
};

/** A fenced caller is held below full access by its link, not its thread, so the refusal names the link. */
export const assertFullAccessNamingLink = (caller: Caller, message: string, what: string) => {
  const origin = fencingLinkOrigin(caller);
  return assertFullAccess(
    caller,
    origin === undefined
      ? message
      : outsideLinkMessage(
          origin,
          `it has that link's ${origin.access === undefined ? "" : `${origin.access} `}access, which is below the full access needed to ${what}.`,
        ),
  );
};
