import type { LinkBadgeTarget } from "@yunoo/client-runtime/link-badges";
import type { ImageSourcePropType } from "react-native";

import { contextChipPresentation } from "../../lib/composerChipPresentation";
import { CONTEXT_CHIP_ICON_SOURCES } from "../../lib/contextChipIcons.generated";
import { markdownLinkIcon } from "../../lib/markdownLinkIcons";
import type { LinkName } from "./linkNames";

export interface BadgeIcon {
  readonly source: ImageSourcePropType;
  /** `muted`, or an accent to make readable; null keeps the picture's own colors. */
  readonly tint: string | null;
}

/** A badge's frame and marks, in the color of the text around it. */
export const BADGE_FILL = 0.05;
export const BADGE_LINE = 0.2;
export const BADGE_MUTED = 0.65;
export const BADGE_NUMBER = 0.68;

/** Linear's own color, as the web has it on each background. */
export const LINEAR_TINT = { light: "#5e6ad2", dark: "#8f98ec" } as const;

export function webLinkIcon(target: LinkBadgeTarget, name: LinkName | undefined): BadgeIcon {
  switch (target.kind) {
    case "linear":
      return {
        source: CONTEXT_CHIP_ICON_SOURCES[target.reference.type === "project" ? "box" : "linear"],
        tint: LINEAR_TINT.light,
      };
    case "pull-request": {
      const state = name?.pullRequestState;
      const { accent, icon } = contextChipPresentation("pull-request", {
        pullRequest: state === "draft" ? { state: "open", isDraft: true } : { state },
      });
      return {
        source: CONTEXT_CHIP_ICON_SOURCES[icon ?? "git-pull-request-arrow"],
        tint: state === undefined ? "muted" : (accent ?? "muted"),
      };
    }
    case "issue":
      return { source: CONTEXT_CHIP_ICON_SOURCES["circle-dot"], tint: "muted" };
    case "site": {
      const logo = markdownLinkIcon(target.host);
      return logo === null
        ? { source: CONTEXT_CHIP_ICON_SOURCES.globe, tint: "muted" }
        : { source: logo.source, tint: logo.tints ? "muted" : null };
    }
  }
}
