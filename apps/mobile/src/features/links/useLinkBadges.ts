import { useAtomValue } from "@effect/atom-react";
import { isLinkTargetLabel } from "@yunoo/client-runtime/link-badges";
import { isMarkdownFileLinkLabel } from "@yunoo/shared/markdownLinks";
import { parseThreadLinkHref } from "@yunoo/shared/threadLinks";
import { useGT } from "gt-react-native";
import { useContext, useMemo, useSyncExternalStore } from "react";
import { Platform, useWindowDimensions } from "react-native";

import { useScreenReaderEnabled } from "../../lib/appState";
import { CONTEXT_CHIP_ICON_SOURCES } from "../../lib/contextChipIcons.generated";
import {
  markdownWithCodeLabels,
  type MarkdownLinks,
  type MarkdownLinkUse,
} from "../../lib/markdownDocument";
import { markdownFileIconSource } from "../../lib/markdownFileIcons";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { MarkdownImageAvailableWidthContext } from "../threads/ThreadMarkdownImage";
import { badgeText, type BadgeName } from "./badgeText";
import { resolveWebLink, type LinkBadgePlace, type WebLink } from "./badgeTarget";
import { useMessageLinks, type MessageLinks } from "./linkBadgeContext";
import type { FirstDrawn } from "./linkBadgeFeed";
import { type BadgeIcon, webLinkIcon } from "./webLinkIcon";
import { linkNameQuestion, linkNamesAtom, type LinkName } from "./linkNames";

/** How a link of a message is drawn. */
export type LinkDrawing =
  /** Its author's own text, underlined; plain while the address is still being written. */
  | { readonly kind: "text"; readonly isWriting: boolean }
  | {
      readonly kind: "badge";
      readonly label: string;
      /** Drawn after the label, in grey. */
      readonly number: string | null;
      readonly icon: BadgeIcon;
      readonly paddingHorizontal: number;
      /** Its sheet is open. */
      readonly isOpen: boolean;
    };

/** Around a badge's text, border included: 1 of border, then 5 and 7 in the design. */
export const BADGE_SIDE = 7;
export const BADGE_BORDER = 0.5;
/** A badge's icon and the gap after it, in ems. */
export const ICON_SLOT = 1.25;
/** Bold text runs up to a tenth wider than the medium the table of widths is for. */
const BOLD_ROOM = 0.92;
/** The table of widths is the bundled font's; the system's runs a little wider. */
export const fontRoom = (fontId: string) => (fontId === "dm-sans" ? 0.98 : 0.9);
/** The native table never gives a cell more. */
const TABLE_CELL_WIDTH = 300;

export interface BadgeLink {
  readonly href: string;
  readonly use: Pick<MarkdownLinkUse, "labels">;
  /** A web page; null for a thread or a file, which open as soon as they are pressed. */
  readonly web: WebLink | null;
}

interface MessageLink extends BadgeLink {
  readonly use: MarkdownLinkUse;
}

function badgeLinks({ uses }: MarkdownLinks, place: LinkBadgePlace): ReadonlyArray<MessageLink> {
  return [...uses].flatMap(([href, use]): MessageLink[] => {
    const web = resolveWebLink(href, place);
    return web !== null ||
      parseThreadLinkHref(href) !== null ||
      resolveMarkdownLinkPresentation(href).kind === "file"
      ? [{ href, use, web }]
      : [];
  });
}

interface DrawnBadge extends BadgeName {
  readonly icon: BadgeIcon;
  /** What a screen reader calls it. */
  readonly kind: string;
  readonly first: FirstDrawn;
}

type BadgeKinds = Readonly<
  Record<
    "linearIssue" | "linearProject" | "pull-request" | "issue" | "site" | "thread" | "file",
    string
  >
>;

export function useBadgeKinds(): BadgeKinds {
  const gt = useGT();
  return {
    linearIssue: gt`Linear issue`,
    linearProject: gt`Linear project`,
    "pull-request": gt`Pull request`,
    issue: gt`Issue`,
    site: gt`Website`,
    thread: gt`Thread`,
    file: gt({ context: "noun" })`File`,
  };
}

/** The native view says what the badge shows, then the text it stands for. */
export const spokenBadge = ({ number, name, kind }: DrawnBadge) =>
  [number, name, kind].filter(Boolean).join(", ");

export function drawnBadge(
  { href, use, web }: BadgeLink,
  known: LinkName | undefined,
  { feed, row }: Pick<MessageLinks, "feed" | "row">,
  kinds: BadgeKinds,
): DrawnBadge {
  const title = known?.title ?? null;
  if (web === null) {
    if (parseThreadLinkHref(href) !== null) {
      const icon = { source: CONTEXT_CHIP_ICON_SOURCES["messages-square"], tint: "muted" };
      // Without its title, the text may be its author's own.
      const first =
        title === null
          ? { isText: true, name: "" }
          : feed.firstDrawn(row, href, () => ({ isText: false, name: title }));
      return { name: title ?? "", number: null, icon, kind: kinds.thread, first };
    }
    const file = resolveMarkdownLinkPresentation(href);
    const name = file.kind === "file" ? file.label : href;
    const isText = use.labels.some((label) => !isMarkdownFileLinkLabel(label, href));
    const icon = {
      source: markdownFileIconSource(file.kind === "file" ? file.icon : "default"),
      tint: null,
    };
    return { name, number: null, icon, kind: kinds.file, first: { isText, name } };
  }
  const { target } = web;
  const icon = webLinkIcon(target, known);
  // Names known when the link first shows decide whether its text only names it.
  const drawn = (name: string, names: ReadonlyArray<string>) =>
    feed.firstDrawn(row, `${href} ${use.labels.join("\n")}`, () => ({
      isText: use.labels.some((label) => !isLinkTargetLabel(label, href, target, names)),
      name,
    }));
  switch (target.kind) {
    case "linear": {
      const kind = target.reference.type === "project" ? kinds.linearProject : kinds.linearIssue;
      const name = title ?? (target.guess || kind);
      return { name, number: target.number, icon, kind, first: drawn(name, [target.guess]) };
    }
    case "site": {
      const { name } = target;
      const [host] = name.split("/", 1);
      return { name, number: null, host, icon, kind: kinds.site, first: drawn(name, []) };
    }
    default: {
      // A title that comes later is for the sheet: the badge keeps the name it had.
      const first = drawn(title ?? target.repository, title === null ? [] : [title]);
      return { name: first.name, number: target.number, icon, kind: kinds[target.kind], first };
    }
  }
}

/** The font sizes the native view draws a text with, before the system's text size. */
interface MarkdownFontSizes {
  readonly text: number;
  /** Inline code, whatever is around it. */
  readonly code: number;
  /** Of h1 to h6. */
  readonly headings: ReadonlyArray<number>;
}

export interface MessageLinkBadges {
  /** The text for the native view, in which the badges' links may be written another way. */
  readonly markdown: string;
  readonly urls: ReadonlyArray<string>;
  readonly drawings: ReadonlyMap<string, LinkDrawing>;
  /** Whether it took the press: `follow` then waits for the sheet's button. */
  readonly press: (href: string, follow: () => void) => boolean;
}

const NO_LINKS: ReadonlyArray<MessageLink> = [];
const subscribeNothing = () => () => undefined;

/** The links of a text of a message as badges; null outside of one. */
export function useLinkBadges(input: {
  readonly markdown: string;
  readonly fontSizes: MarkdownFontSizes;
  /** The text cannot be selected, so how its links are written shows nowhere. */
  readonly mayRewrite: boolean;
  /** Files the text embeds, which have their own label. */
  readonly embeds: ReadonlySet<string>;
}): MessageLinkBadges | null {
  const { markdown, fontSizes, mayRewrite, embeds } = input;
  const message = useMessageLinks();
  const { fontScale } = useWindowDimensions();
  const { fontId } = useAppearancePreferences();
  const textWidth = useContext(MarkdownImageAvailableWidthContext);
  const speaks = useScreenReaderEnabled();
  const place = message?.place ?? null;
  const feed = message?.feed ?? null;
  const isWriting = message?.isWriting ?? false;
  const read = useMemo(
    () => feed?.linksOf(markdown, isWriting) ?? null,
    [feed, isWriting, markdown],
  );
  const links = useMemo(
    () => (place === null || read === null ? NO_LINKS : badgeLinks(read, place)),
    [read, place],
  );
  const questions = useMemo(
    () =>
      links.flatMap(({ href, use, web }) => {
        const question = isWriting && use.mayGrow ? null : linkNameQuestion(href, web);
        return question === null ? [] : [question];
      }),
    [links, isWriting],
  );
  const names = useAtomValue(linkNamesAtom(place?.environmentId ?? null, questions));
  const openHref = useSyncExternalStore(message?.feed.subscribe ?? subscribeNothing, () =>
    message === null ? null : message.feed.openHref(message.row),
  );
  const kinds = useBadgeKinds();
  if (message === null || read === null) return null;

  const isSmall = Platform.OS === "ios" && mayRewrite;
  // An address has one badge, so its name fits where it is drawn the largest. The system's text
  // size applies to the text, not to the sides.
  const sizeOf = ({ headings, hasCodeLabel }: MarkdownLinkUse) =>
    fontScale *
    (isSmall && hasCodeLabel
      ? fontSizes.code
      : Math.max(...headings.map((level) => fontSizes.headings[level - 1] ?? fontSizes.text)));
  const roomOf = ({ depth, inTable, isBold }: MarkdownLinkUse, size: number) => {
    if (textWidth <= 0) return Number.POSITIVE_INFINITY;
    // A list takes its marker, as wide as two digits, and the gap after it.
    const line = textWidth - depth * (12 + 1.6 * fontSizes.text) * fontScale;
    const width = Math.max(1, inTable ? Math.min(line, TABLE_CELL_WIDTH) : line);
    const text = (width - 2 * BADGE_SIDE) / size - ICON_SLOT;
    return text * fontRoom(fontId) * (isBold ? BOLD_ROOM : 1);
  };

  const drawings = new Map<string, LinkDrawing>();
  const badges = new Set<string>();
  for (const link of links) {
    const { href, use } = link;
    if (embeds.has(href)) continue;
    if (isWriting && use.mayGrow) {
      drawings.set(href, { kind: "text", isWriting: true });
      continue;
    }
    const badge = drawnBadge(link, names[href], message, kinds);
    if (badge.first.isText) {
      drawings.set(href, { kind: "text", isWriting: false });
      continue;
    }
    badges.add(href);
    const size = sizeOf(use);
    const { text, number, spare } = speaks
      ? { text: spokenBadge(badge), number: null, spare: 0 }
      : badgeText(badge.first.name, badge, roomOf(use, size));
    drawings.set(href, {
      kind: "badge",
      label: text,
      number,
      icon: badge.icon,
      paddingHorizontal: BADGE_SIDE - BADGE_BORDER + (spare * size) / 2,
      isOpen: href === openHref,
    });
  }
  return {
    markdown: isSmall ? markdownWithCodeLabels(markdown, read, badges) : markdown,
    urls: links.map(({ href }) => href),
    drawings,
    press: (href, follow) => {
      if (drawings.get(href)?.kind === "text" && isWriting) {
        if (links.some((link) => link.href === href && link.use.mayGrow)) return true;
      }
      const web = links.find((link) => link.href === href)?.web ?? null;
      if (web === null) return false;
      const { environmentId } = message.place;
      message.feed.open({ ...web, row: message.row, href, environmentId, follow });
      return true;
    },
  };
}
