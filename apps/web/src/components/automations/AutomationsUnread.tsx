import type { EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";

import { automationEnvironment } from "~/state/automations";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../ui/button";

/** Says that the automations of a machine could not be read, and reads them again. */
export function AutomationsUnread(props: {
  readonly environmentId: EnvironmentId;
  /** Said only when there are several machines. */
  readonly machine?: string | undefined;
  /** Those read before are on screen. */
  readonly isListed: boolean;
}) {
  const gt = useGT();
  const { environmentId, isListed, machine } = props;
  const query = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  return (
    <div role="alert" className="flex items-center gap-1.5 px-2 text-sm text-warning-foreground">
      <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0">
        {machine === undefined
          ? isListed
            ? gt`The automations could not be read. Those shown may be out of date.`
            : gt`The automations could not be read.`
          : isListed
            ? gt`The automations on ${{ machine }} could not be read. Those shown may be out of date.`
            : gt`The automations on ${{ machine }} could not be read.`}
      </span>
      <Button
        variant="outline"
        size="xs"
        className="ms-2"
        disabled={query.isPending}
        onClick={query.refresh}
      >
        <T>Try again</T>
      </Button>
    </div>
  );
}
