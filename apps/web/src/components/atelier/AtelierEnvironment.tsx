import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";

import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

/**
 * The computer whose skills the Atelier shows: the one the address names when it is connected,
 * else this one, else the first connected. Null while none is connected.
 */
export function useAtelierEnvironment(asked: string | undefined) {
  const primary = usePrimaryEnvironmentId();
  const connectedIds = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const connected = environments.filter((environment) =>
    connectedIds.includes(environment.environmentId),
  );
  const environmentId =
    connected.find((environment) => environment.environmentId === asked)?.environmentId ??
    connected.find((environment) => environment.environmentId === primary)?.environmentId ??
    connected[0]?.environmentId ??
    null;
  return { environmentId, connected };
}

/** Shown only when more than one computer is connected. */
export function AtelierEnvironmentPicker(props: {
  readonly environmentId: EnvironmentId | null;
  readonly connected: ReturnType<typeof useAtelierEnvironment>["connected"];
  readonly onChange: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  if (props.connected.length < 2 || props.environmentId === null) return null;
  return (
    <Select
      value={props.environmentId}
      onValueChange={(value) => {
        const next = props.connected.find((environment) => environment.environmentId === value);
        if (next) props.onChange(next.environmentId);
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-auto max-w-72"
        aria-label={gt({ context: "a Yunoo server to pick" })`Environment`}
      >
        <SelectValue>
          {props.connected.find((environment) => environment.environmentId === props.environmentId)
            ?.label ?? props.environmentId}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {props.connected.map((environment) => (
          <SelectItem key={environment.environmentId} value={environment.environmentId}>
            {environment.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
