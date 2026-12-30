import {
  deviceToolUpdateOwnership,
  deviceToolUpdatePolicy,
  deviceToolVersionLabels,
} from "@yunoo/client-runtime/state/device";
import type { DeviceServiceState } from "@yunoo/contracts";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";

/** Says which device tools a host runs, and who updates them. */
export function showDeviceToolVersions(
  state: DeviceServiceState | null,
  hostId: string | undefined,
) {
  const host = state?.hosts.find((candidate) => candidate.id === hostId);
  Dialog.alert(
    m(msg("Device tool versions")),
    m(deviceToolUpdateOwnership) +
      "\n\n" +
      deviceToolUpdatePolicy(host?.tools, m) +
      "\n\n" +
      deviceToolVersionLabels(host?.tools, m).join("\n") +
      "\n" +
      (host?.toolInspectionError ?? state?.hostStatuses[hostId ?? ""]?.detail ?? ""),
  );
}
