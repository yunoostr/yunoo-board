import { useNavigate } from "@tanstack/react-router";
import { AuthFilesystemReadScope, type EnvironmentId } from "@yunoo/contracts";
import { part, plural, T, useGT } from "gt-react";
import { CodeIcon, TriangleAlertIcon } from "~/icons";

import type { EnvironmentCodeWorkflows } from "@yunoo/client-runtime/state/codeWorkflows";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScopeDenied } from "~/state/session";
import { ListRow } from "../new-design/ListRow";
import { Button } from "../ui/button";

/** What keeps a machine's workflow files from all showing as rows, and the way to them. */
export function CodeWorkflowsNotice(props: {
  readonly from: EnvironmentCodeWorkflows;
  readonly label: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, hasFileProblem, state } = props.from;
  if (state !== "unread" && !hasFileProblem) return null;
  return (
    <div role="status" className="flex items-center gap-1.5 px-2 text-sm text-warning-foreground">
      <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0">
        {state === "unread"
          ? gt`The workflows written in code on ${{ machine: props.label }} could not be read.`
          : gt`Something is wrong with the workflow files on ${{ machine: props.label }}.`}
      </span>
      {state === "unread" ? null : (
        <Button
          variant="outline"
          size="xs"
          className="ms-2"
          onClick={() =>
            void navigate({
              to: "/automations/$environmentId/code",
              params: { environmentId },
              search: { files: true },
            })
          }
        >
          <T>See the files</T>
        </Button>
      )}
    </div>
  );
}

/**
 * The workflow files of a machine, as one line. Stopped, how many of their runs wait for it, and
 * the way to read and allow them; allowed, the way to them, where they are stopped too. Nothing
 * when there is no file and no unfinished run.
 */
export function WorkflowFilesRow(props: {
  readonly environmentId: EnvironmentId;
  /** Its files run. */
  readonly isAllowed: boolean;
  /** Whether it says what is in its folder: an older server does not. */
  readonly hasReview: boolean;
  readonly label: string;
  /** Said only when there are several machines. */
  readonly machine: string | undefined;
  readonly isOpen: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, hasReview, isAllowed } = props;
  const cannotRead = useEnvironmentScopeDenied(environmentId, AuthFilesystemReadScope);
  const query = useEnvironmentQuery(
    cannotRead || !hasReview
      ? null
      : serverEnvironment.workflowFilesReview({ environmentId, input: {} }),
  );
  const review = query.data;
  if (isAllowed && cannotRead) return null;
  if (hasReview && !cannotRead && review === null && query.error === null) return null;
  // Neither a folder nor a count that could not be read says that there is nothing.
  const isEmpty =
    review !== null &&
    review.digest !== null &&
    review.files.length === 0 &&
    review.unfinishedRuns === 0;
  if (isEmpty) return null;
  const offBy = review?.offBy ?? null;
  const count = review?.unfinishedRuns ?? null;
  const files = review?.files.length ?? 0;
  const text = isAllowed
    ? files === 0
      ? gt`Allowed to run.`
      : gt`${plural(
          { count: files },
          {
            one: part`${{ count: files }} file, allowed to run.`,
            other: part`${{ count: files }} files, allowed to run.`,
          },
        )}`
    : cannotRead
      ? gt`This connection cannot allow workflow files. Use a client that can use the terminal.`
      : review === null
        ? gt`The workflow files could not be read`
        : offBy !== null
          ? gt`${{ organization: offBy }} keeps workflows off on ${{ name: props.label }}.`
          : count === null
            ? gt`Stopped until you allow them. Some of their runs may be unfinished.`
            : count === 0
              ? gt`Stopped until you allow them.`
              : gt`${plural(
                  { count },
                  {
                    one: part`Stopped until you allow them, with ${{ count }} unfinished run.`,
                    other: part`Stopped until you allow them, with ${{ count }} unfinished runs.`,
                  },
                )}`;
  const open = () =>
    void navigate({
      to: "/automations/$environmentId/code",
      params: { environmentId },
      search: { files: true },
    });
  return (
    <ListRow
      icon={
        <span className="grid size-6 shrink-0 place-items-center rounded-nd-control border border-nd-line text-nd-text-muted">
          <CodeIcon aria-hidden className="size-3.5" />
        </span>
      }
      label={gt`Workflow files`}
      description={props.machine === undefined ? text : `${props.machine} · ${text}`}
      title={text}
      selected={props.isOpen}
      disabled={cannotRead || offBy !== null}
      onClick={open}
    />
  );
}
