import { useGT } from "gt-react";
import type { EnvironmentId } from "@yunoo/contracts";

import { cn } from "~/lib/utils";
import { useDisconnectedEnvironments } from "~/state/bots";
import { EnvironmentContextChip } from "../EnvironmentContextChip";
import { WorkspacePageContainer } from "../WorkspacePageContainer";

/** The name of the environment a bot lives on. Callers draw it only when bots span several. */
export function BotEnvironmentBadge(props: { environmentId: EnvironmentId }) {
  return <EnvironmentContextChip record={{ environmentId: props.environmentId, label: "" }} />;
}

/**
 * One line for each environment that is not connected, so its missing bots are explained.
 * `only` keeps the lines of those environments, for a page that shows just some of them.
 */
export function DisconnectedEnvironmentNotes(props: {
  only?: ReadonlyArray<EnvironmentId>;
  className?: string;
}) {
  const gt = useGT();
  const disconnected = useDisconnectedEnvironments().filter(
    ({ environmentId }) => props.only === undefined || props.only.includes(environmentId),
  );
  return disconnected.map(({ environmentId, label }) => (
    <p
      key={environmentId}
      role="status"
      data-testid={`bots-disconnected-${environmentId}`}
      className={cn("text-sm text-muted-foreground", props.className)}
    >
      {gt`${{ label }} is disconnected. Its bots are hidden until it reconnects.`}
    </p>
  ));
}

/** The notes of every disconnected environment, in a page container. */
export function DisconnectedEnvironmentLines() {
  const disconnected = useDisconnectedEnvironments();
  if (disconnected.length === 0) return null;
  return (
    <WorkspacePageContainer className="gap-2 pb-0">
      <DisconnectedEnvironmentNotes />
    </WorkspacePageContainer>
  );
}
