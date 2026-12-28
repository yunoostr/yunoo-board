import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AuthFilesystemReadScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  type WorkflowFilesReview,
  type WorkflowReviewedFile,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { visibleSource } from "./workflowFiles.logic";
import { WorkflowsEmpty } from "./WorkflowsEmpty";

/** The code a server would run as workflows, for a person to read before they let it. */
export function WorkflowFilesConsent({
  environmentId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(
    serverEnvironment.workflowFilesReview({ environmentId, input: {} }),
  );
  const allow = useAtomCommand(serverEnvironment.allowWorkflowFiles, { reportFailure: false });
  const canAllow = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const cannotRead = useEnvironmentScopeDenied(environmentId, AuthFilesystemReadScope);
  // What the server answered in place of what was read: the files as they are since.
  const [changed, setChanged] = useState<WorkflowFilesReview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [isAllowing, setIsAllowing] = useState(false);
  const review = changed ?? query.data;

  const readAgain = () => {
    setChanged(null);
    setFailure(null);
    query.refresh();
  };
  const confirm = async (digest: string) => {
    setIsAllowing(true);
    setFailure(null);
    const result = await allow({ environmentId, input: { digest } });
    setIsAllowing(false);
    if (result._tag === "Success") {
      // Allowed, the page moves on to the runs by itself.
      if (!result.value.isAllowed) setChanged(result.value);
      return;
    }
    setFailure(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Something went wrong.`,
    );
  };

  if (cannotRead) {
    return (
      <WorkflowsEmpty
        title={gt`Workflows are off`}
        description={
          <T>
            This connection cannot allow workflow files. Use a client that can use the terminal.
          </T>
        }
      />
    );
  }
  if (review === null) {
    return query.error === null ? (
      <p className="p-6 text-sm text-muted-foreground" role="status">
        <T>Loading the workflow files…</T>
      </p>
    ) : (
      <WorkflowsEmpty
        title={gt`The workflow files could not be read`}
        description={
          <>
            {query.error}{" "}
            <button type="button" className="underline underline-offset-2" onClick={readAgain}>
              <T>Retry</T>
            </button>
          </>
        }
      />
    );
  }
  if (review.offBy !== null) {
    return (
      <WorkflowsEmpty
        title={gt`Workflows are off`}
        description={gt`${{ organization: review.offBy }} keeps workflows off on ${{ name: label }}.`}
      />
    );
  }
  const { digest, files } = review;
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold text-balance">
            {gt`Let workflow files run on ${{ name: label }}?`}
          </h2>
          <p className="text-sm text-muted-foreground">
            <T>
              These files are code. Once allowed, they can do anything you can on that computer:
              read and change files, use the network, start agents. Until then, none of them runs.
            </T>
          </p>
        </div>
        {changed === null ? null : (
          <Alert variant="warning" role="alert">
            <AlertTitle>
              <T>The files changed since you read them</T>
            </AlertTitle>
            <AlertDescription>
              <T>Nothing was allowed. Here they are as they are now: read them again.</T>
            </AlertDescription>
          </Alert>
        )}
        <section className="flex flex-col gap-3" aria-label={gt`Workflow files`}>
          <p className="text-xs wrap-anywhere text-muted-foreground">
            <T>Folder:</T> <code>{review.directory}</code>
            {review.directoryLinksTo === null ? null : (
              <>
                {" · "}
                <T>Link to:</T> <code>{review.directoryLinksTo}</code>
              </>
            )}
          </p>
          {digest === null ? (
            <Alert variant="error" role="alert">
              <AlertTitle>
                <T>This folder cannot be read</T>
              </AlertTitle>
              <AlertDescription>
                <T>It cannot be allowed until its files can be shown here.</T>
              </AlertDescription>
            </Alert>
          ) : files.length === 0 ? (
            <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">
              <T>There is no workflow file yet.</T>
            </p>
          ) : (
            files.map((file) => <ReviewedFile key={file.name} file={file} />)
          )}
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            <T>If you allow them</T>
          </h3>
          <ul className="flex list-disc flex-col gap-1.5 ps-5 text-sm text-muted-foreground">
            <li>
              <T>
                Every file added to this folder or changed later runs too, without asking you again,
                even when an agent wrote it.
              </T>
            </li>
            <li>
              <T>A file can load other code from that computer, which is not shown here.</T>
            </li>
            <li>
              <T>
                The schedules in these files start. One that came due while they were off may start
                right away.
              </T>
            </li>
            {review.unfinishedRuns === null ? (
              <li>
                <T>Runs that were not finished go on.</T>
              </li>
            ) : review.unfinishedRuns === 0 ? null : (
              <li>
                {gt`${plural(
                  { count: review.unfinishedRuns },
                  {
                    one: part`${{ count: review.unfinishedRuns }} run that was not finished goes on.`,
                    other: part`${{ count: review.unfinishedRuns }} runs that were not finished go on.`,
                  },
                )}`}
              </li>
            )}
            <li>
              <T>
                You can stop them at any time in{" "}
                <Link to="/settings/labs" className="underline underline-offset-2">
                  Settings → Labs
                </Link>
                .
              </T>
            </li>
          </ul>
        </section>
        {canAllow ? null : (
          <p className="text-sm text-warning-foreground">
            <T>
              This connection cannot allow workflow files. Use a client that can use the terminal.
            </T>
          </p>
        )}
        {failure === null ? null : (
          <p role="alert" className="text-sm text-destructive-foreground">
            {failure}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={digest === null || !canAllow || isAllowing || query.isPending}
            onClick={() => {
              if (digest !== null) void confirm(digest);
            }}
          >
            {files.length === 0 ? <T>Allow this folder</T> : <T>Allow these files</T>}
          </Button>
          <Button variant="outline" disabled={isAllowing || query.isPending} onClick={readAgain}>
            <T>Read the folder again</T>
          </Button>
        </div>
      </div>
    </div>
  );
}

function ReviewedFile({ file }: { readonly file: WorkflowReviewedFile }) {
  return (
    <article className="overflow-hidden rounded-md border">
      <header className="flex flex-wrap items-baseline gap-x-2 border-b bg-muted/40 px-3 py-1.5 text-xs">
        <h3 className="font-mono font-medium wrap-anywhere">{file.name}</h3>
        {file.linksTo === null ? null : (
          <span className="wrap-anywhere text-muted-foreground">
            <T>Link to:</T> <code>{file.linksTo}</code>
          </span>
        )}
      </header>
      {file.source === null ? (
        <p className="px-3 py-2 text-xs text-warning-foreground">
          <T>This file cannot be read now. If you allow the folder, it runs once it can be.</T>
        </p>
      ) : (
        <pre
          // Scrolled with the keyboard too.
          tabIndex={0}
          className="max-h-96 overflow-auto px-3 py-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere"
        >
          {visibleSource(file.source)}
        </pre>
      )}
      {file.isCut ? (
        <p className="border-t px-3 py-1.5 text-xs text-warning-foreground">
          <T>This file is longer than what is shown. Open it on that computer to read the rest.</T>
        </p>
      ) : null}
    </article>
  );
}
