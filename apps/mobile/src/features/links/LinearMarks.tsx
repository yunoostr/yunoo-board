import type { ThreadDotState } from "@yunoo/client-runtime/state/thread-dot";
import type { LinearIssueMatch } from "@yunoo/contracts";
import { Image } from "react-native";

import { ThreadDot } from "../../components/ThreadDot";
import { CONTEXT_CHIP_ICON_SOURCES } from "../../lib/contextChipIcons.generated";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { LINEAR_TINT } from "./webLinkIcon";

/** The mark an issue of Yunoo has for the same kind of state. */
const LINEAR_STATUS_DOT: Record<string, ThreadDotState["dot"]> = {
  triage: "queued",
  backlog: "queued",
  unstarted: "replied",
  started: "working",
  completed: "done",
  canceled: "stopped",
  duplicate: "stopped",
};

/** A Linear issue's state, in the color its team gave it. Its name is for the text next to it. */
export function LinearStatusMark(props: {
  readonly status: Pick<NonNullable<LinearIssueMatch["status"]>, "type" | "color">;
}) {
  return (
    <ThreadDot
      state={{
        dot: LINEAR_STATUS_DOT[props.status.type] ?? "replied",
        detail: null,
        connection: null,
      }}
      color={props.status.color}
      size={16}
    />
  );
}

export function LinearLogo() {
  const { themeAppearance } = useAppearancePreferences();
  return (
    <Image
      source={CONTEXT_CHIP_ICON_SOURCES.linear}
      style={{ width: 16, height: 16 }}
      tintColor={LINEAR_TINT[themeAppearance]}
    />
  );
}
