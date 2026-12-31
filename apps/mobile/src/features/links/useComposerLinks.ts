import { useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@yunoo/contracts";
import { useState } from "react";
import { Platform, useWindowDimensions } from "react-native";

import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useEnvironmentPreviewTunnelOff, useProjects } from "../../state/entities";
import { useScreenReaderEnabled } from "../../lib/appState";
import { contextChipAccent } from "../../lib/composerChipPresentation";
import { markdownIconAssetUri } from "../../lib/markdownFileIcons";
import { createNativeComposerTheme } from "../../lib/nativeComposerTheme";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { loopbackUrlForDevice } from "../browser/browserTabs";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { badgeText } from "./badgeText";
import { resolveWebLink, type WebLink } from "./badgeTarget";
import {
  ComposerLinks,
  type ComposerLinkToken,
  type DraftEdit,
  type ShownDraft,
  type TextRange,
} from "./composerLinks";
import { LinkBadgeFeed } from "./linkBadgeFeed";
import { linkNameQuestion, linkNamesAtom } from "./linkNames";
import {
  BADGE_SIDE,
  drawnBadge,
  fontRoom,
  ICON_SLOT,
  spokenBadge,
  useBadgeKinds,
} from "./useLinkBadges";
import { BADGE_FILL, BADGE_LINE, BADGE_MUTED } from "./webLinkIcon";

/** The field takes this from the width of the screen, until it has measured itself. */
const AROUND_FIELD = 170;
const ROW = "composer";

const withAlpha = (hex: string, alpha: number) =>
  `${hex.slice(0, 7)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;

interface DraftLink extends TextRange {
  readonly source: string;
  readonly href: string;
  readonly web: WebLink;
}

/** The addresses of a draft as badges, named as in a sent message. None without an environment. */
export function useComposerLinks(input: {
  readonly value: string;
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly fontSize: number;
}) {
  const { value, environmentId, projectId, fontSize } = input;
  // The order of Android's events does not tell a selection written over from one that closed.
  const [links] = useState(() => new ComposerLinks({ addsSpaces: Platform.OS !== "android" }));
  const [feed] = useState(() => new LinkBadgeFeed());
  const [width, setWidth] = useState<number | null>(null);
  const { width: screenWidth, fontScale } = useWindowDimensions();
  const { fontId } = useAppearancePreferences();
  const speaks = useScreenReaderEnabled();
  const theme = useUniwindTheme();
  const kinds = useBadgeKinds();
  const projects = useProjects();
  const follow = useFollowLink(environmentId, projectId);

  const drafted =
    environmentId === null
      ? []
      : links.badgesOf(value).flatMap(({ start, end }): DraftLink[] => {
          const source = value.slice(start, end);
          const href = /^www\./i.test(source) ? `http://${source}` : source;
          const web = resolveWebLink(href, { environmentId, projectId, projects });
          return web === null ? [] : [{ start, end, source, href, web }];
        });
  const names = useAtomValue(
    linkNamesAtom(
      environmentId,
      drafted.flatMap(({ href, web }) => linkNameQuestion(href, web) ?? []),
    ),
  );

  const { text } = createNativeComposerTheme(theme);
  // Android's editor sizes text in sp; the iOS one gets a size that has the system's in it.
  const size = Platform.OS === "ios" ? fontSize : fontSize * fontScale;
  const room =
    (((width ?? screenWidth - AROUND_FIELD) - 2 * BADGE_SIDE) / size - ICON_SLOT) *
    fontRoom(fontId);
  const tokens = drafted.map(({ start, end, source, href, web }): ComposerLinkToken => {
    const link = { href, use: { labels: [source] }, web };
    const badge = drawnBadge(link, names[href], { feed, row: ROW }, kinds);
    const drawn = speaks ? spokenBadge(badge) : badgeText(badge.first.name, badge, room).text;
    const { number } = badge;
    const hasNumber = !speaks && number !== null && drawn.endsWith(` ${number}`);
    const { source: icon, tint } = badge.icon;
    return {
      type: "context",
      source,
      start,
      end,
      // The editors put a space of their own before the detail.
      label: hasNumber ? drawn.slice(0, -number.length - 1) : drawn,
      detail: hasNumber ? number : "",
      accent: text,
      iconUri: markdownIconAssetUri(icon) ?? null,
      tintsIcon: tint !== null,
      badge: {
        fill: withAlpha(text, BADGE_FILL),
        line: withAlpha(text, BADGE_LINE),
        detail: withAlpha(text, BADGE_MUTED),
        icon:
          tint === null || tint === "muted"
            ? withAlpha(text, BADGE_MUTED)
            : (contextChipAccent(tint, theme, text) ?? text),
      },
    };
  });

  return {
    tokens,
    feed,
    onWidth: setWidth,
    edit: (edit: DraftEdit, shown: ShownDraft) =>
      environmentId === null ? edit : links.edit(edit, shown),
    onSelection: (selection: TextRange) => links.select(selection),
    /** Whether it took the press. */
    press: (pressed: TextRange) => {
      const link = drafted.find(({ start, end }) => start === pressed.start && end === pressed.end);
      if (link === undefined || environmentId === null) return false;
      const { href, web } = link;
      feed.open({ ...web, row: ROW, href, environmentId, follow: () => follow(href) });
      return true;
    },
  };
}

/** Opens a page as the same link of a sent message does. */
function useFollowLink(environmentId: EnvironmentId | null, projectId: ProjectId | null) {
  const navigation = useNavigation();
  const previewTunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const openPullRequest = useOpenPullRequest(
    environmentId === null || projectId === null ? {} : { context: { environmentId, projectId } },
  );
  return (href: string) => {
    // The browser would open the phone's own localhost.
    const deviceUrl = previewTunnelOff ? null : loopbackUrlForDevice(href);
    if (deviceUrl !== null && environmentId !== null) {
      navigation.navigate("ThreadLocalPreview", {
        environmentId: String(environmentId),
        url: deviceUrl,
      });
      return;
    }
    void openPullRequest(href);
  };
}
