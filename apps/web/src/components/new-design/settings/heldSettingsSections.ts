import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useEffect } from "react";

import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useEnvironments } from "../../../state/environments";
import {
  type OptionalSettingsSections,
  useOptionalSettingsSections,
} from "../../settings/useSettingsNavigation";

const NONE: OptionalSettingsSections = {
  secrets: false,
  tools: false,
  composio: false,
  appProtection: false,
  vault: false,
};

const Held = Schema.Struct({
  secrets: Schema.Boolean,
  tools: Schema.Boolean,
  composio: Schema.Boolean,
  appProtection: Schema.Boolean,
  // Absent from what a version before the vault kept.
  vault: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
});

/**
 * The optional sections, as they were last time until a machine reports its settings: the list
 * then never moves under the pointer as the app opens.
 */
export function useHeldSettingsSections(pathname: string): OptionalSettingsSections {
  const { environments } = useEnvironments();
  const { secrets, tools, composio, appProtection, vault } = useOptionalSettingsSections(pathname);
  const known = environments.some((environment) => environment.serverConfig !== null);
  const [held, setHeld] = useLocalStorage("yunoo:settings-optional-sections", NONE, Held);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- remembers in this browser what the machines answered, for the next start
  useEffect(() => {
    if (known) setHeld({ secrets, tools, composio, appProtection, vault });
  }, [known, secrets, tools, composio, appProtection, vault, setHeld]);
  if (known) return { secrets, tools, composio, appProtection, vault };
  return { ...held, appProtection: held.appProtection || appProtection };
}
