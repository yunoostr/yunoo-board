import type { PushKind, PushKinds } from "@yunoo/contracts";
import { useState } from "react";

import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { PUSH_KIND_OPTIONS } from "./pushKinds";

/**
 * One switch per kind. Every switch waits while a change is being sent, so a second change cannot
 * be lost when the first one fails and puts its switch back.
 */
export function PushKindSwitches(props: {
  readonly kinds: PushKinds;
  readonly labels: Readonly<Record<PushKind, string>>;
  readonly disabled: boolean;
  readonly onChange: (kind: PushKind, on: boolean) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  return PUSH_KIND_OPTIONS.map((kind) => (
    <SettingsSwitchRow
      key={kind}
      icon="bell.badge"
      label={props.labels[kind]}
      value={props.kinds.includes(kind)}
      disabled={props.disabled || pending}
      onValueChange={(on) => {
        setPending(true);
        void props.onChange(kind, on).finally(() => setPending(false));
      }}
    />
  ));
}
