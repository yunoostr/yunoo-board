import type { MenuAction } from "@react-native-menu/menu";
import type { EnvironmentId, PreviewSessionSnapshot } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";

import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";
import {
  BROWSER_APPEARANCES,
  BROWSER_VIEWPORTS,
  useBrowserTabCommands,
} from "./useBrowserTabCommands";

export function BrowserTabMenu({
  environmentId,
  tab,
  streaming,
  onPaste,
  onReleaseControl,
}: {
  readonly environmentId: EnvironmentId;
  readonly tab: PreviewSessionSnapshot;
  readonly streaming: boolean;
  readonly onPaste?: () => void;
  readonly onReleaseControl?: () => void;
}) {
  const commands = useBrowserTabCommands(environmentId, tab);
  const gt = useGT();
  const resolveMessage = useMessages();

  const closeAction: MenuAction = {
    id: "close",
    title: gt`Close tab`,
    image: "xmark",
    attributes: { destructive: true, disabled: !commands.canClose },
  };
  // The device preview has its own webview and tunnel, so it doesn't wait for the stream.
  const openOnDevice: MenuAction[] = commands.openOnDevice
    ? [{ id: "open-on-device", title: gt`Open on this device`, image: "iphone" }]
    : [];
  const actions: MenuAction[] = [
    ...openOnDevice,
    ...(onPaste
      ? [{ id: "paste", title: gt({ context: "verb" })`Paste`, image: "doc.on.clipboard" }]
      : []),
    ...(onReleaseControl
      ? [{ id: "release-control", title: gt`Release control`, image: "hand.raised" }]
      : []),
    { id: "hard-reload", title: gt`Hard reload`, image: "arrow.clockwise.circle" },
    {
      id: "appearance",
      title: gt`Appearance`,
      image: "circle.lefthalf.filled",
      subactions: BROWSER_APPEARANCES.map((option) => ({
        id: `appearance:${option.id}`,
        title: resolveMessage(option.title),
        state: option.id === commands.colorScheme ? "on" : "off",
      })),
    },
    {
      id: "zoom",
      title: gt`Zoom (${{ percent: commands.zoomPercent }}%)`,
      image: "plus.magnifyingglass",
      subactions: [
        { id: "zoom:in", title: gt`Zoom in`, image: "plus.magnifyingglass" },
        { id: "zoom:out", title: gt`Zoom out`, image: "minus.magnifyingglass" },
        { id: "zoom:reset", title: gt`Actual size`, image: "1.magnifyingglass" },
      ],
    },
    {
      id: "viewport",
      title: gt`Viewport`,
      image: "rectangle.and.arrow.up.right.and.arrow.down.left",
      subactions: BROWSER_VIEWPORTS.map((option) => ({
        id: `viewport:${option.id}`,
        title: resolveMessage(option.title),
        state: option.id === commands.viewportId ? "on" : "off",
      })),
    },
    {
      id: "site-data",
      title: gt`Site data`,
      image: "trash",
      subactions: [
        { id: "clear:cookies", title: gt`Clear cookies`, attributes: { destructive: true } },
        { id: "clear:cache", title: gt`Clear cache`, attributes: { destructive: true } },
      ],
    },
    closeAction,
  ];

  const onAction = (id: string) => {
    if (id === "close") return void commands.close();
    if (id === "open-on-device") return commands.openOnDevice?.();
    if (id === "paste") return onPaste?.();
    if (id === "release-control") return onReleaseControl?.();
    if (id === "hard-reload") return void commands.run({ hardReload: true });
    if (id === "zoom:in") return void commands.zoomBy(1);
    if (id === "zoom:out") return void commands.zoomBy(-1);
    if (id === "zoom:reset") return void commands.resetZoom();
    if (id === "clear:cookies") return void commands.run({ clear: "cookies" });
    if (id === "clear:cache") return void commands.run({ clear: "cache" });
    if (id.startsWith("appearance:")) {
      const option = BROWSER_APPEARANCES.find((candidate) => `appearance:${candidate.id}` === id);
      if (option) void commands.run({ colorScheme: option.id });
      return;
    }
    if (id.startsWith("viewport:")) {
      const option = BROWSER_VIEWPORTS.find((candidate) => `viewport:${candidate.id}` === id);
      if (option) void commands.resize(option.setting);
    }
  };

  return (
    <Menu
      // Remount when streaming changes, so an open menu never keeps offering
      // the other state's actions.
      key={streaming ? "streaming" : "idle"}
      accessible
      accessibilityLabel={gt`Browser tab options`}
      accessibilityRole="button"
      actions={streaming ? actions : [...openOnDevice, closeAction]}
      onPressAction={({ nativeEvent }) => onAction(nativeEvent.event)}
    >
      <ControlPill icon="ellipsis" accessibilityLabel={gt`Browser tab options`} />
    </Menu>
  );
}
