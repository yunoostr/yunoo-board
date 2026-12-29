import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  splitReplyDeliverables,
  type ReplyDeliverable,
  type ReplyParts,
} from "@yunoo/client-runtime/reply-deliverables";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { EMPTY_ASSET_URL_ATOM } from "@yunoo/client-runtime/state/assets";
import type { AssetResource, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { fileBasename, workspaceRelativeFilePath } from "@yunoo/shared/path";
import { Atom } from "effect/reactivity";
import { select, useGT, useLocale, useMessages } from "gt-react";
import { DownloadIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { assetEnvironment } from "~/state/assets";
import { useQuietThreadShell } from "~/state/entities";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { useLinkedThreadPullRequestSummary } from "~/state/pullRequests";
import { serverEnvironment } from "~/state/server";
import { readPreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import { downloadMedia } from "../media/mediaContent";
import { changeRequestTermKind } from "../pullRequest/changeRequestTerm";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { resolvePullRequestState } from "../pullRequest/pullRequestPresentation";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  fileKindPresentation,
  formatFileSize,
  replyFileState,
  type ReplyFileState,
} from "./ReplyDeliverables.logic";

// Its own atom: every provider status push replaces the config, and each reply reads this.
const signsWorkspaceDownloadsAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make(
    (get) =>
      get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
        .workspaceFileDownloads === true,
  ),
);

/** A finished reply, apart from what it hands over. All of it stays in the body until then. */
export function useReplyParts(input: {
  text: string;
  streaming: boolean;
  cwd: string | undefined;
  threadRef: ScopedThreadRef | null;
}): ReplyParts {
  const { text, streaming, cwd, threadRef } = input;
  const supported = useAtomValue(signsWorkspaceDownloadsAtom(threadRef?.environmentId ?? null));
  return splitReplyDeliverables(text, !streaming && supported ? cwd : undefined);
}

/** The files and pull requests a reply hands over, one row each. */
export function ReplyDeliverables({
  threadRef,
  cwd,
  deliverables,
  className,
}: {
  threadRef: ScopedThreadRef | null;
  cwd: string | undefined;
  deliverables: ReadonlyArray<ReplyDeliverable>;
  className?: string;
}) {
  if (deliverables.length === 0 || threadRef === null || cwd === undefined) return null;
  return (
    <ul className={cn("divide-y divide-border/60 rounded-xl border border-border/70", className)}>
      {deliverables.map((entry) =>
        entry.kind === "file" ? (
          <ReplyFileRow key={entry.path} threadRef={threadRef} cwd={cwd} path={entry.path} />
        ) : (
          <ReplyChangeRequestRow
            key={entry.url}
            threadRef={threadRef}
            url={entry.url}
            label={entry.label}
          />
        ),
      )}
    </ul>
  );
}

function DeliverableRow({
  icon,
  name,
  source,
  detail,
  children,
}: {
  icon: ReactNode;
  name: string;
  /** The path or address behind the name. */
  source: string;
  detail: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex min-h-13 items-center gap-3 ps-3.5 pe-2 text-sm">
      {icon}
      <div className="min-w-0 flex-1 py-2">
        <SharedTooltipTrigger
          render={
            <span
              dir="auto"
              // Thread find counts the link this row replaces.
              data-thread-find-text="true"
              className="block w-fit max-w-full truncate font-medium"
            />
          }
          label={source}
          variant="path"
        >
          {name}
        </SharedTooltipTrigger>
        {/* Wraps: this line says why a file cannot be opened. */}
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </div>
      {children}
    </li>
  );
}

function ReplyFileRow({
  threadRef,
  cwd,
  path,
}: {
  threadRef: ScopedThreadRef;
  cwd: string;
  path: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { environmentId, threadId } = threadRef;
  const access = useFilesystemReadAccess(environmentId, m);
  const resource: AssetResource = {
    _tag: "workspace-file",
    threadId,
    path,
    disposition: "attachment",
  };
  const target = { environmentId, input: { resource } };
  // The server's answer to the download itself, so a row never offers what a click would refuse.
  const state = replyFileState(
    access,
    useAtomValue(access.canReadFiles ? assetEnvironment.createUrl(target) : EMPTY_ASSET_URL_ATOM),
  );
  const sign = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const [downloading, setDownloading] = useState(false);
  const name = fileBasename(path);
  const { Icon, label } = fileKindPresentation(name);

  // A refusal here also updates the row, which then says why and drops its buttons.
  const open = async () => {
    if ((await sign(target))._tag === "Failure") return;
    useRightPanelStore.getState().openFile(threadRef, workspaceRelativeFilePath(path, cwd) ?? path);
  };
  const download = async () => {
    setDownloading(true);
    const signed = await sign(target);
    if (signed._tag === "Success") {
      const httpBaseUrl = readPreparedConnection(environmentId)?.httpBaseUrl;
      const url = httpBaseUrl && resolveAssetUrl(httpBaseUrl, signed.value.relativeUrl);
      const failure = url
        ? await downloadMedia(url, name).then(
            () => null,
            (cause) => thrownErrorMessage(cause, m) ?? gt`Please try again.`,
          )
        : gt`Reconnect to the environment and try again.`;
      if (failure !== null) {
        toastManager.add({
          type: "error",
          title: gt`Could not download file`,
          description: failure,
        });
      }
    }
    setDownloading(false);
  };

  const refusal: Record<Exclude<ReplyFileState["kind"], "ready" | "offline">, string> = {
    checking: m(label),
    "no-access": gt`This device is not allowed to read files`,
    missing: gt`File not found`,
    outside: gt`Outside the project, so it cannot be opened from here`,
    unreadable: gt`Could not read this file.`,
  };

  return (
    <DeliverableRow
      icon={<Icon aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />}
      name={name}
      source={path}
      detail={
        state.kind === "ready"
          ? gt`${{ kind: m(label) }}, ${{ size: formatFileSize(state.byteLength, locale) }}`
          : state.kind === "offline"
            ? state.reason
            : refusal[state.kind]
      }
    >
      {state.kind === "ready" ? (
        <>
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost-muted"
                disabled={downloading}
                aria-label={gt`Download ${{ label: name }}`}
                onClick={() => void download()}
              />
            }
            label={gt({ context: "verb, saves a file" })`Download`}
          >
            {downloading ? <Spinner className="size-4" /> : <DownloadIcon className="size-4" />}
          </SharedTooltipTrigger>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={gt`Open ${{ title: name }}`}
            onClick={() => void open()}
          >
            {gt({ context: "verb, opens a file" })`Open`}
          </Button>
        </>
      ) : null}
    </DeliverableRow>
  );
}

function ReplyChangeRequestRow({
  threadRef,
  url,
  label,
}: {
  threadRef: ScopedThreadRef;
  url: string;
  label: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const openPrLink = useOpenPrLink(threadRef);
  const thread = useQuietThreadShell(threadRef);
  const link = sourceControlClients.parseChangeRequestUrl(url)?.link ?? null;
  // Only what Yunoo already holds: the thread's saved link and the answers other views got.
  // A reply on screen asks the host nothing.
  const known = useLinkedThreadPullRequestSummary(
    threadRef.environmentId,
    thread?.projectId ?? null,
    link,
  );
  if (link === null) return null;
  const saved = thread?.pullRequests?.find(
    (candidate) =>
      candidate.host === link.host &&
      candidate.repository === link.repository &&
      candidate.number === link.number,
  )?.snapshot;
  const pr = known ?? saved ?? null;
  const presentation =
    pr === null
      ? null
      : resolvePullRequestState({ state: pr.state, isDraft: pr.isDraft === true }, m);
  const Icon = presentation?.Icon ?? PullRequestGlyph.pullRequest;
  const term = changeRequestTermKind(
    (sourceControlClients.findByChangeRequestUrl(url) ?? sourceControlClients.get(undefined))
      .changeRequest,
  );
  const number = link.number;
  const reference = gt`${select(
    { term },
    { mr: "Merge request", cr: "Change request", other: "Pull request" },
  )} #${{ number }}`;
  const checks = {
    passing: gt({ context: "after a pull request's number" })`checks passed`,
    failing: gt({ context: "after a pull request's number" })`checks failed`,
    pending: gt({ context: "after a pull request's number" })`checks running`,
  };
  const status =
    pr?.state === "open" && pr.checksState
      ? checks[pr.checksState]
      : presentation?.label.toLowerCase();
  const isPlainLabel = /^(?:https?:\/\/|#?\d+$)/iu.test(label);
  const name = pr?.title ?? (isPlainLabel ? `${link.repository}#${number}` : label);

  return (
    <DeliverableRow
      icon={
        <Icon
          aria-hidden
          className={cn(
            "size-4.5 shrink-0",
            presentation?.toneClassName ?? "text-muted-foreground",
          )}
        />
      }
      name={name}
      source={url}
      detail={
        status === undefined
          ? reference
          : gt`${select(
              { term },
              { mr: "Merge request", cr: "Change request", other: "Pull request" },
            )} #${{ number }}, ${{ state: status }}`
      }
    >
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={
          pr?.state === "open" ? gt`Review ${{ title: name }}` : gt`Open ${{ title: name }}`
        }
        onClick={(event) => openPrLink(event, url)}
      >
        {pr?.state === "open"
          ? gt({ context: "verb, reads a pull request" })`Review`
          : gt({ context: "verb, opens a pull request" })`Open`}
      </Button>
    </DeliverableRow>
  );
}
