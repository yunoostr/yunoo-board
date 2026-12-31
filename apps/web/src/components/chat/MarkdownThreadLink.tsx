import type { EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { MessagesSquareIcon } from "~/icons";
import {
  formatHostedThreadLink,
  guessThreadLinkRef,
  threadLinkCandidates,
  type ThreadLink,
} from "@yunoo/shared/threadLinks";
import { unknownThreadLinkLabel } from "@yunoo/shared/threadLinksCopy";
import { resolveLinkedThreadOpen } from "@yunoo/client-runtime/linked-thread";

import { configuredHostedAppUrl } from "../../hostedPairing";
import { useThreadRefs, useThreadShell } from "../../state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../../state/environments";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { openLinkedThreadRead } from "../../lib/sideChatPane";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { UnresolvedChip } from "../contextChipParts";
import { ThreadContextChip } from "../ThreadContextChip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { writtenLinkAttributes, type WrittenLink } from "../../lib/writtenLink";
import { ChosenTextLink, LinkBadge, useLinkBadges } from "./LinkBadge";

/** `label` is the link's written text; an autolink has none. */
export function MarkdownThreadLink(props: {
  readonly environmentId: EnvironmentId;
  /** The thread the link is written in; a linked environment's thread can open in its right panel. */
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly link: ThreadLink;
  readonly label: string | null;
  /** The address as written, for copying text whose thread is unknown. */
  readonly href?: string;
  /** The link as written, address and all. */
  readonly written?: WrittenLink;
  /** Where the link stands in the message's text. */
  readonly place?: number | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const badge = useLinkBadges();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const panelRef = props.threadRef ?? null;
  const candidates = threadLinkCandidates(props.link, props.environmentId);
  const writtenRef = candidates[0]!;
  const place = `${props.place} ${writtenRef.environmentId} ${writtenRef.threadId}`;
  const writtenLink = props.written === undefined ? {} : writtenLinkAttributes(props.written);
  const written = useThreadShell(writtenRef);
  const saved = useEnvironmentIdentities().some(
    (environment) => environment.environmentId === writtenRef.environmentId,
  );
  const connected = useConnectedEnvironmentIds().includes(writtenRef.environmentId);
  // A thread on a machine this client is not connected to still reads through the one that links to it.
  const linkedLabel = useLinkedEnvironments(
    connected || writtenRef.environmentId === props.environmentId ? null : props.environmentId,
    writtenRef.environmentId,
  ).get(writtenRef.environmentId);
  // A shell cached from an earlier connection does not make the thread open there now.
  const linked =
    resolveLinkedThreadOpen({
      environmentId: writtenRef.environmentId,
      viaEnvironmentId: props.environmentId,
      own: saved ? { connected } : undefined,
      linked: linkedLabel !== undefined,
    }) === "linked";
  const reachable = saved && !linked;
  const lookup = useEnvironmentQuery(
    written === null && reachable
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId: writtenRef.environmentId,
          input: { threadIds: candidates.map((ref) => ref.threadId) },
        })
      : null,
  );
  const settled = lookup.isSuccess && !lookup.isPending;
  const target =
    written !== null
      ? { ref: writtenRef, metadata: written }
      : (candidates.flatMap((ref) => {
          const metadata = lookup.data?.[ref.threadId];
          return metadata ? [{ ref, metadata }] : [];
        })[0] ?? null);
  const missing = target === null && (settled || !reachable);
  const guess = missing && props.link.environmentId === null;
  const refs = useThreadRefs(guess);
  const remoteRef = guess
    ? guessThreadLinkRef(
        props.link,
        refs.filter((ref) => ref.environmentId !== writtenRef.environmentId),
      )
    : null;
  const remote = useThreadShell(remoteRef);
  const resolved = target ?? (remoteRef && remote ? { ref: remoteRef, metadata: remote } : null);
  if (linked && linkedLabel !== undefined) {
    const knownTitle = badge ? (written?.title ?? null) : (props.label ?? written?.title ?? null);
    const title = knownTitle ?? gt`Thread on ${{ label: linkedLabel }}`;
    const shared = {
      render: (
        <button
          type="button"
          {...trigger(
            (intent) =>
              openLinkedThreadRead({
                panelRef,
                target: {
                  viaEnvironmentId: props.environmentId,
                  ...writtenRef,
                  label: linkedLabel,
                  title: knownTitle,
                },
                intent,
                navigate,
              }),
            // Outside a thread there is no panel to read it in.
            { panel: panelRef !== null },
          )}
        />
      ),
      "aria-label": gt`Thread, ${{ title }}`,
      "data-markdown-copy": formatHostedThreadLink(writtenRef, title, configuredHostedAppUrl()),
    };
    return (
      <SharedTooltipTrigger
        render={
          badge && knownTitle === null && props.label !== null ? (
            <ChosenTextLink {...shared}>{props.label}</ChosenTextLink>
          ) : badge ? (
            <LinkBadge
              {...shared}
              icon={<MessagesSquareIcon className="text-muted-foreground" />}
              name={title}
              place={place}
              {...writtenLink}
            />
          ) : (
            <ContextChip {...shared} kind="thread">
              <MessagesSquareIcon />
              <ContextChipLabel>{title}</ContextChipLabel>
            </ContextChip>
          )
        }
        label={gt`Read the thread on ${{ label: linkedLabel }}`}
      />
    );
  }
  if (missing && resolved === null) {
    const unknown = unknownThreadLinkLabel(props.link, props.environmentId, messages);
    if (badge && props.label !== null) {
      return (
        <SharedTooltipTrigger
          render={
            <span
              tabIndex={0}
              data-markdown-copy={props.href ? `[${props.label}](${props.href})` : undefined}
              className="underline decoration-dotted underline-offset-[0.2em]"
            >
              {props.label}
            </span>
          }
          label={unknown}
        />
      );
    }
    return <UnresolvedChip label={props.label ?? unknown} tooltip={unknown} />;
  }
  const ref = resolved?.ref ?? writtenRef;
  const title = resolved?.metadata.title.trim() || (badge ? null : props.label) || gt`Thread`;
  return (
    <ThreadContextChip
      record={{ ...ref, title }}
      projectId={resolved?.metadata.projectId ?? null}
      copyMarkdown={formatHostedThreadLink(ref, title, configuredHostedAppUrl())}
      {...(badge ? { badge: { place, ...writtenLink } } : {})}
    />
  );
}
