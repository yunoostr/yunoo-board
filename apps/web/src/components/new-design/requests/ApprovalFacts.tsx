import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import type { EnvironmentId, ProjectId, RuntimeMode } from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useProject } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { runtimeModeConfig } from "../../chat/runtimeModeConfig";
import { RequestFact, RequestFacts } from "./RequestCard";

/** Where a request would act: the folder, the machine and what its thread may do there. */
export function ApprovalFacts(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly worktreePath: string | null;
  readonly runtimeMode: RuntimeMode;
  /** What this kind of request adds. */
  readonly children?: ReactNode;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const project = useProject(scopeProjectRef(environmentId, props.projectId));
  const machine = useEnvironment(environmentId)?.label;
  return (
    <RequestFacts>
      <RequestFact label={gt({ context: "the folder a command runs in" })`Where`}>
        {props.worktreePath === null ? (
          <T>Project folder</T>
        ) : (
          <code className="font-mono text-xs">{props.worktreePath}</code>
        )}
      </RequestFact>
      {project === null || project.isScratch ? null : (
        <RequestFact label={gt`Project`}>{project.title}</RequestFact>
      )}
      <RequestFact label={gt`Machine`}>{machine ?? environmentId}</RequestFact>
      <RequestFact label={gt`Permission mode`}>
        {m(runtimeModeConfig[props.runtimeMode].label)}
      </RequestFact>
      {props.children}
    </RequestFacts>
  );
}
