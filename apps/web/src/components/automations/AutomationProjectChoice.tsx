import type { Automation, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { useProjects } from "~/state/entities";
import { Choice } from "./automationFields";
import { useProjectAt, useServicesAt } from "./automationStepText";

/** The services of the server's projects, by project, as the editor read them. */
export type Services = Automation["services"];

/** The projects on the step's service: Linear's for a Linear step, GitHub's for GitHub. */
export function ProjectChoice(props: {
  readonly environmentId: EnvironmentId;
  readonly value: string | undefined;
  readonly services?: Services;
  readonly kind?: "issues" | "pullRequests";
  readonly disabled?: boolean;
  readonly onChange: (project: string) => void;
}) {
  const gt = useGT();
  const kind = props.kind;
  const servicesAt = useServicesAt(props.environmentId, props.services);
  const value = useProjectAt(props.environmentId)(props.value)?.id ?? props.value;
  const service = kind === undefined ? undefined : servicesAt(props.value)?.[kind];
  const projects = useProjects().filter(
    (project) =>
      project.id === value ||
      (project.environmentId === props.environmentId &&
        project.isScratch !== true &&
        project.archivedAt == null &&
        (kind === undefined ||
          (service === undefined || service === null
            ? (props.services?.[project.id]?.[kind] ?? null) !== null
            : props.services?.[project.id]?.[kind] === service))),
  );
  return (
    <Choice
      label={gt`Project`}
      name="project"
      value={value}
      disabled={props.disabled === true}
      options={projects.map((project) => [project.id, project.title] as const)}
      onChange={props.onChange}
    />
  );
}
