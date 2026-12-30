import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_PREVIEW_ZOOM_FACTOR,
  type EnvironmentId,
  FILL_PREVIEW_VIEWPORT,
  PREVIEW_ZOOM_LEVELS,
  type PreviewAdjustInput,
  type PreviewSessionSnapshot,
  type PreviewViewportSetting,
} from "@yunoo/contracts";
import { PREVIEW_VIEWPORT_PRESETS } from "@yunoo/shared/previewViewport";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { useEnvironmentPreviewTunnelOff } from "../../state/entities";
import { previewEnvironment } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import { browserTabUrl, loopbackUrlForDevice } from "./browserTabs";
import { useOpenLocalPreview } from "./useOpenLocalPreview";

export const BROWSER_APPEARANCES = [
  {
    id: "system",
    title: msg({ context: "appearance option, follow the system theme" })`System`,
  },
  { id: "light", title: msg({ context: "appearance option" })`Light` },
  { id: "dark", title: msg({ context: "appearance option" })`Dark` },
] as const;

export const BROWSER_VIEWPORTS = [
  { id: "fill", title: msg("Fit to screen"), setting: FILL_PREVIEW_VIEWPORT },
  ...(["Phone", "Tablet", "Desktop"] as const).flatMap((category) => {
    const preset = PREVIEW_VIEWPORT_PRESETS.find((candidate) => candidate.category === category);
    if (!preset) return [];
    const setting: PreviewViewportSetting = {
      _tag: "preset",
      presetId: preset.id,
      width: preset.width,
      height: preset.height,
    };
    const title =
      category === "Phone"
        ? msg`Phone (${{ device: preset.label }})`
        : category === "Tablet"
          ? msg`Tablet (${{ device: preset.label }})`
          : msg`Desktop (${{ device: preset.label }})`;
    return [{ id: `preset:${preset.id}`, title, setting }];
  }),
];

/** What a browser tab's options read and change, whatever draws them. */
export function useBrowserTabCommands(environmentId: EnvironmentId, tab: PreviewSessionSnapshot) {
  const openLocalPreview = useOpenLocalPreview();
  const tunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const adjust = useAtomCommand(previewEnvironment.adjust, "browser tab change");
  const resize = useAtomCommand(previewEnvironment.resize, "browser viewport change");
  const close = useAtomCommand(previewEnvironment.close, "browser tab close");
  const canClose = useAtomValue(previewEnvironment.close.permissionAtom(environmentId));
  const target = { threadId: tab.threadId as PreviewAdjustInput["threadId"], tabId: tab.tabId };
  const zoomFactor = tab.zoomFactor ?? DEFAULT_PREVIEW_ZOOM_FACTOR;
  const zoomIndex = PREVIEW_ZOOM_LEVELS.indexOf(zoomFactor);
  const deviceUrl = tunnelOff ? null : loopbackUrlForDevice(browserTabUrl(tab));

  const run = async (change: Omit<PreviewAdjustInput, "threadId" | "tabId">) => {
    const result = await adjust({ environmentId, input: { ...target, ...change } });
    if (result._tag === "Failure") Dialog.alert(m(msg("Could not change this browser tab")));
  };
  const zoomBy = (step: -1 | 1) =>
    run({
      zoomFactor:
        PREVIEW_ZOOM_LEVELS[
          Math.min(
            Math.max((zoomIndex < 0 ? 7 : zoomIndex) + step, 0),
            PREVIEW_ZOOM_LEVELS.length - 1,
          )
        ]!,
    });

  return {
    colorScheme: tab.colorScheme ?? "system",
    zoomPercent: Math.round(zoomFactor * 100),
    viewportId:
      tab.viewport === undefined || tab.viewport._tag === "fill"
        ? "fill"
        : tab.viewport._tag === "preset"
          ? `preset:${tab.viewport.presetId}`
          : "custom",
    canClose,
    run,
    zoomBy,
    resetZoom: () => run({ zoomFactor: DEFAULT_PREVIEW_ZOOM_FACTOR }),
    resize: async (viewport: PreviewViewportSetting) => {
      const result = await resize({ environmentId, input: { ...target, viewport } });
      if (result._tag === "Failure") Dialog.alert(m(msg("Could not change the viewport")));
    },
    close: async () => {
      const result = await close({ environmentId, input: target });
      if (result._tag === "Failure") Dialog.alert(m(msg("Could not close this browser tab")));
    },
    /** Null for a page this device cannot reach by itself. */
    openOnDevice: deviceUrl
      ? () => openLocalPreview({ environmentId, threadId: tab.threadId }, deviceUrl)
      : null,
  };
}
