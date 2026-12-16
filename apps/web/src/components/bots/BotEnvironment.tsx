import { useGT } from "gt-react";
import type { EnvironmentId } from "@yunoo/contracts";

import { useDisconnectedEnvironments } from "~/state/bots";
import { EnvironmentContextChip } from "../EnvironmentContextChip";
import { WorkspacePageContainer } from "../WorkspacePageContainer";

/** The name of the environment a bot lives on. Callers draw it only when bots span several. */
export function BotEnvironmentBadge(props: { environmentId: EnvironmentId }) {
  return <EnvironmentContextChip record={{ environmentId: props.environmentId, label: "" }} />;
}

/** One line for each environment that is not connected, so its missing bots are explained. */
export function DisconnectedEnvironmentLines() {
  const gt = useGT();
  const disconnected = useDisconnectedEnvironments();
  if (disconnected.length === 0) return null;
  return (
    <WorkspacePageContainer className="gap-2 pb-0">
      {disconnected.map(({ environmentId, label }) => (
        <p
          key={environmentId}
          role="status"
          data-testid={`bots-disconnected-${environmentId}`}
          className="text-sm text-muted-foreground"
        >
          {gt`${{ label }} is disconnected. Its bots are hidden until it reconnects.`}
        </p>
      ))}
    </WorkspacePageContainer>
  );
}
