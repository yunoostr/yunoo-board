import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Image: { resolveAssetSource: (source: { readonly uri: string }) => source },
}));
vi.mock("../lib/contextChipIcons.generated", () => ({
  CONTEXT_CHIP_ICON_SOURCES: new Proxy({}, { get: (_, name) => ({ uri: String(name) }) }),
  PROVIDER_CHIP_ICONS: {},
}));
vi.mock("../lib/contextChipIconSource", () => ({ contextChipIconSource: () => undefined }));
vi.mock("../lib/markdownFileIcons", () => ({ markdownFileIconSource: () => undefined }));
vi.mock("../lib/markdownLinkIcons", () => ({ markdownLinkIcon: () => null }));
vi.mock("../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../features/links/useLinkBadges", () => ({ BADGE_BORDER: 0.5 }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ fontFamilies: { regular: "Regular", medium: "Medium" } }),
}));

import type { LinkDrawing } from "../features/links/useLinkBadges";
import { chatPairTextStyles } from "../new-design/chat/chatMarkdownStyles";
import { getNewDesignColors } from "../new-design/colors";
import { getMobileThemeRuntimeVariables } from "../lib/mobileThemeVariables";
import type { SelectableMarkdownTextProps } from "./SelectableMarkdownText.types";
import { useEnrichedLinkVariants } from "./useEnrichedLinkVariants";

const URL = "https://github.com/acme/site/pull/48";
const NO_FILES: ReadonlySet<string> = new Set();
const PROPS = {
  markdown: "",
  textStyle: { color: "#1c1c1c" },
} as SelectableMarkdownTextProps;

async function drawn(
  badge: { readonly number: string | null; readonly isOpen: boolean },
  textStyle = PROPS.textStyle,
) {
  const drawings = new Map<string, LinkDrawing>([
    [
      URL,
      {
        kind: "badge",
        label: "Sign-up page",
        icon: { source: { uri: "icon" }, tint: null },
        paddingHorizontal: 6.5,
        ...badge,
      },
    ],
  ]);
  let result: ReturnType<typeof useEnrichedLinkVariants> | undefined;
  function Probe() {
    result = useEnrichedLinkVariants([URL], { ...PROPS, textStyle }, NO_FILES, drawings);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  await act(async () => root.unmount());
  return {
    variant: Object.values(result?.linkVariants ?? {})[0],
    content: result?.linkPillContent[URL],
  };
}

it("gives the native badge its number apart, grey and smaller", async () => {
  const { variant, content } = await drawn({ number: "#48", isOpen: false });
  expect(content).toMatchObject({ label: "Sign-up page", trailingLabel: "#48" });
  expect(variant?.pill).toMatchObject({
    trailingLabelColor: "rgba(28, 28, 28, 0.68)",
    trailingLabelFontFamily: "Regular",
    trailingLabelFontScale: 0.92,
    hitSlopVertical: 9,
  });
  const site = await drawn({ number: null, isOpen: false });
  expect(site.content?.trailingLabel).toBeUndefined();
});

it("looks under a finger as it does while its sheet is open", async () => {
  const resting = (await drawn({ number: "#48", isOpen: false })).variant;
  const open = (await drawn({ number: "#48", isOpen: true })).variant;
  expect(open).toMatchObject({
    backgroundColor: "rgba(28, 28, 28, 0.11)",
    pill: { borderColor: "rgba(28, 28, 28, 0.36)" },
  });
  expect(resting).toMatchObject({
    backgroundColor: "rgba(28, 28, 28, 0.05)",
    pill: {
      borderColor: "rgba(28, 28, 28, 0.2)",
      pressedBackgroundColor: "rgba(28, 28, 28, 0.11)",
      pressedBorderColor: "rgba(28, 28, 28, 0.36)",
    },
  });
});

it("draws the same badge in a row of a table, whose text is greyer", async () => {
  const theme = getMobileThemeRuntimeVariables("yunoo", "dark", "ios");
  const { detail } = chatPairTextStyles(
    PROPS.textStyle,
    getNewDesignColors("yunoo", "dark", theme),
    "Medium",
  );
  expect(detail.color).not.toBe(PROPS.textStyle.color);
  const badge = { number: "#48", isOpen: false };
  expect(await drawn(badge, detail)).toEqual(await drawn(badge));
});
