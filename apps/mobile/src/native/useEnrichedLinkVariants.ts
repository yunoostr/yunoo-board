import { modelChipIcon } from "../lib/contextChipIconSource";
import { useMemo } from "react";
import {
  assistantCitationLabel,
  parseAssistantCitationHref,
} from "@yunoo/shared/assistantCitations";
import { Image } from "react-native";
import type { LinkPillContent, MarkdownStyle } from "react-native-enriched-markdown";
import type { ComposerContextRecord } from "@yunoo/contracts";
import type { MessageResolver } from "../i18n/messages";
import { contextChipAccent, contextChipPresentation } from "../lib/composerChipPresentation";
import { CONTEXT_CHIP_ICON_SOURCES } from "../lib/contextChipIcons.generated";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { contextChipIconSource } from "../lib/contextChipIconSource";
import { markdownFileIconSource } from "../lib/markdownFileIcons";
import { markdownLinkIcon } from "../lib/markdownLinkIcons";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { useUniwindTheme } from "../lib/useUniwindTheme";
import { NUMBER_SCALE } from "../features/links/badgeText";
import { BADGE_BORDER, type LinkDrawing } from "../features/links/useLinkBadges";
import { BADGE_FILL, BADGE_LINE, BADGE_MUTED, BADGE_NUMBER } from "../features/links/webLinkIcon";
import { resolveMarkdownFileIcon, resolveMarkdownLinkPresentation } from "../lib/markdownLinks";
import type {
  MarkdownLinkCustomization,
  SelectableMarkdownTextProps,
} from "./SelectableMarkdownText.types";
import {
  enrichedContextLinkPresentation,
  enrichedLinkVariantPattern,
  enrichedModelReference,
  enrichedSkillReference,
  enrichedThreadLinkPresentation,
} from "../lib/enrichedLinkPresentation";
import { formatProviderSkillDisplayName } from "@yunoo/shared/inlineSkills";

function chipCustomization(
  chip: ReturnType<typeof enrichedContextLinkPresentation>,
): MarkdownLinkCustomization | undefined {
  if (!chip) return undefined;
  return {
    label: chip.label,
    icon: contextChipIconSource(chip.icon),
    chip: { accent: chip.accent, tintsIcon: chip.icon.kind === "chip" },
  };
}

export function enrichedContextLinkCustomization(
  href: string,
  records?: ReadonlyArray<ComposerContextRecord>,
  resolve?: MessageResolver,
  locale?: string,
) {
  return chipCustomization(enrichedContextLinkPresentation(href, records, resolve, locale));
}

export function enrichedThreadLinkCustomization(href: string) {
  return chipCustomization(enrichedThreadLinkPresentation(href));
}

export function withChipIcon(
  customization: MarkdownLinkCustomization | undefined,
  iconUri: string | undefined,
): MarkdownLinkCustomization | undefined {
  return iconUri && customization?.chip
    ? {
        ...customization,
        icon: { uri: iconUri },
        chip: { ...customization.chip, tintsIcon: false },
      }
    : customization;
}

function presentation(
  url: string,
  props: Pick<SelectableMarkdownTextProps, "linkCustomization" | "skills" | "models" | "textStyle">,
): MarkdownLinkCustomization | undefined {
  const custom = props.linkCustomization?.(url);
  if (custom) return custom;
  const citation = parseAssistantCitationHref(url);
  if (citation)
    return {
      label: assistantCitationLabel(citation),
      icon: CONTEXT_CHIP_ICON_SOURCES["message-circle"],
      chip: { accent: contextChipPresentation("citation").accent, tintsIcon: true },
    };
  const context = enrichedContextLinkCustomization(url);
  if (context) return context;
  const skill = enrichedSkillReference(url, props.skills);
  if (skill)
    return {
      label: formatProviderSkillDisplayName(skill),
      icon: CONTEXT_CHIP_ICON_SOURCES.skill,
      chip: { accent: contextChipPresentation("skill").accent, tintsIcon: true },
    };
  const model = enrichedModelReference(url, props.models);
  if (model) {
    const icon = modelChipIcon(model);
    return {
      label: model.label,
      icon: icon.source,
      chip: {
        accent: icon.accent,
        tintsIcon: icon.tintsIcon,
      },
    };
  }
  const link = resolveMarkdownLinkPresentation(url);
  if (link.kind === "file")
    return {
      label: link.label,
      icon: markdownFileIconSource(link.icon),
      chip: { accent: contextChipPresentation("mention").accent, tintsIcon: false },
    };
  const icon = link.kind === "external" ? markdownLinkIcon(link.host) : null;
  return icon
    ? {
        color: props.textStyle.linkColor,
        icon: icon.source,
        ...(icon.tints ? { iconTintColor: props.textStyle.linkColor } : {}),
      }
    : undefined;
}

const NO_DRAWINGS: ReadonlyMap<string, LinkDrawing> = new Map();
/** Under a finger, and while its sheet is open. */
const OPEN_BADGE_FILL = 0.11;
const OPEN_BADGE_LINE = 0.36;
/** A line of text is a small target: a badge takes touches this far above and below itself. */
const BADGE_REACH = 9;

type BadgeDrawing = Extract<LinkDrawing, { kind: "badge" }>;

function drawnLinkVariant(
  drawing: LinkDrawing,
  color: string,
  fontFamilies: ReturnType<typeof useAppearancePreferences>["fontFamilies"],
) {
  if (drawing.kind === "text") return { color, underline: !drawing.isWriting };
  const { isOpen, paddingHorizontal } = drawing;
  const openBorder = themeColorWithAlpha(color, OPEN_BADGE_LINE);
  const openFill = themeColorWithAlpha(color, OPEN_BADGE_FILL);
  return {
    pill: {
      borderColor: isOpen ? openBorder : themeColorWithAlpha(color, BADGE_LINE),
      borderWidth: BADGE_BORDER,
      borderRadius: 6,
      paddingHorizontal,
      paddingVertical: 0,
      trailingLabelColor: themeColorWithAlpha(color, BADGE_NUMBER),
      trailingLabelFontFamily: fontFamilies.regular,
      trailingLabelFontScale: NUMBER_SCALE,
      pressedBackgroundColor: openFill,
      pressedBorderColor: openBorder,
      hitSlopVertical: BADGE_REACH,
    },
    fontFamily: fontFamilies.medium,
    color,
    underline: false,
    backgroundColor: isOpen ? openFill : themeColorWithAlpha(color, BADGE_FILL),
  };
}

function drawnIcon(
  { icon, isOpen }: BadgeDrawing,
  theme: ReturnType<typeof useUniwindTheme>,
  color: string,
) {
  const source = isOpen ? CONTEXT_CHIP_ICON_SOURCES["arrow-up-right"] : icon.source;
  const tint = isOpen ? "muted" : icon.tint;
  return {
    iconUri: Image.resolveAssetSource(source)?.uri,
    ...(tint === null
      ? {}
      : {
          iconTintColor:
            tint === "muted"
              ? themeColorWithAlpha(color, BADGE_MUTED)
              : (contextChipAccent(tint, theme, color) ?? color),
        }),
  };
}

export function useEnrichedLinkVariants(
  urls: ReadonlyArray<string>,
  props: SelectableMarkdownTextProps,
  fileHrefs: ReadonlySet<string>,
  drawings: ReadonlyMap<string, LinkDrawing> = NO_DRAWINGS,
) {
  const { linkCustomization, skills, models, textStyle, fileEmbedLabel } = props;
  const badgeColor = textStyle.badgeColor ?? textStyle.color;
  const theme = useUniwindTheme();
  const { fontFamilies } = useAppearancePreferences();
  const links = useMemo(() => {
    const byUrl = new Map<string, MarkdownLinkCustomization>();
    for (const url of urls) {
      if (byUrl.has(url) || drawings.has(url)) continue;
      const label = fileHrefs.has(url) ? fileEmbedLabel?.(url, false) : null;
      const value = label
        ? {
            label,
            color: textStyle.fileTextColor,
            icon: markdownFileIconSource(resolveMarkdownFileIcon(label)),
          }
        : presentation(url, { linkCustomization, skills, models, textStyle });
      if (value) byUrl.set(url, value);
    }
    return byUrl;
  }, [urls, linkCustomization, skills, models, textStyle, fileHrefs, fileEmbedLabel, drawings]);
  const chipForegrounds = useMemo(
    () =>
      new Map(
        [...links].map(([url, link]) => [
          url,
          link.chip
            ? (contextChipAccent(link.chip.accent, theme, textStyle.color) ?? textStyle.color)
            : undefined,
        ]),
      ),
    [links, textStyle, theme],
  );
  const icons = useMemo(
    () =>
      new Map(
        [...links].map(([url, link]) => [
          url,
          {
            iconUri: link.icon ? Image.resolveAssetSource(link.icon)?.uri : undefined,
            iconTintColor: link.chip?.tintsIcon ? chipForegrounds.get(url) : link.iconTintColor,
          },
        ]),
      ),
    [chipForegrounds, links],
  );
  // A link that shows its own text wraps with its icon in front; a pill is one unbreakable box,
  // so only links that swap in a short label become pills.
  const linkVariants = useMemo<MarkdownStyle["linkVariants"]>(
    () =>
      Object.fromEntries([
        ...[...drawings].map(([url, drawing]) => [
          enrichedLinkVariantPattern(url),
          drawnLinkVariant(
            drawing,
            drawing.kind === "badge" ? badgeColor : textStyle.color,
            fontFamilies,
          ),
        ]),
        ...[...links].map(([url, link]) => {
          const chipForeground = chipForegrounds.get(url);
          const icon = icons.get(url);
          const inlineIconUri = link.label === undefined && icon?.iconUri;
          return [
            enrichedLinkVariantPattern(url),
            {
              ...(inlineIconUri
                ? { inlineIcon: { iconUri: inlineIconUri, iconTintColor: icon.iconTintColor } }
                : {
                    pill: {
                      borderColor: "transparent",
                      borderWidth: 0,
                      borderRadius: 6,
                      paddingHorizontal: 5,
                      paddingVertical: 2,
                    },
                  }),
              fontFamily: chipForeground ? fontFamilies.medium : textStyle.fontFamily,
              color: chipForeground ?? link.color ?? textStyle.fileTextColor,
              // A pill or a chip already reads as something to touch.
              underline: inlineIconUri ? (textStyle.linkUnderline ?? false) : false,
              backgroundColor: "transparent",
            },
          ];
        }),
      ]),
    [badgeColor, chipForegrounds, drawings, fontFamilies, icons, links, textStyle],
  );
  const linkPillContent = useMemo<Record<string, LinkPillContent>>(
    () =>
      Object.fromEntries([
        ...[...links].map(([url, link]) => [url, { label: link.label, ...icons.get(url) }]),
        ...[...drawings].flatMap(([url, drawing]) =>
          drawing.kind === "text"
            ? []
            : [
                [
                  url,
                  {
                    label: drawing.label,
                    trailingLabel: drawing.number ?? undefined,
                    ...drawnIcon(drawing, theme, badgeColor),
                  },
                ],
              ],
        ),
      ]),
    [badgeColor, drawings, icons, links, theme],
  );
  return { linkVariants, linkPillContent };
}
