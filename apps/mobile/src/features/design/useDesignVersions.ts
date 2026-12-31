import {
  DESIGN_FORMAT,
  DesignError,
  type DesignTarget,
  type DesignVersion,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { designEnvironment } from "../../state/design";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";

const isDesignError = Schema.is(DesignError);

/** The versions of a design, to look at. Only a computer brings one back. */
export function useDesignVersions({
  environmentId,
  target,
  isOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly target: DesignTarget;
  /** The list is on screen. */
  readonly isOpen: boolean;
}) {
  const [looking, lookAt] = useState<DesignVersion | null>(null);
  const isKept =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.designVersions === true;
  const list = useEnvironmentQuery(
    isOpen && isKept ? designEnvironment.versions({ environmentId, input: { target } }) : null,
  );
  const version = useEnvironmentQuery(
    looking === null
      ? null
      : designEnvironment.version({
          environmentId,
          input: { target, versionId: looking.id, revision: looking.revision },
        }),
  );
  const past = version.data;
  const isReadable = past !== null && past.format <= DESIGN_FORMAT;
  return {
    /** False for a server that keeps no versions. */
    isKept,
    /** Null until the server said. */
    versions: list.data?.versions ?? null,
    listFailed: list.error !== null && list.data === null,
    retryList: list.refresh,
    looking,
    lookAt,
    /** What it held, once it is here. */
    past: isReadable ? past.elements : null,
    failure:
      isReadable || (version.error === null && past === null)
        ? null
        : isDesignError(version.failure) && version.failure.reason === "not-found"
          ? ("gone" as const)
          : ("failed" as const),
  };
}
