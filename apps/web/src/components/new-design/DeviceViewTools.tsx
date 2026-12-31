import type { DeviceHostSummary, DeviceSummary } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { PictureInPicture2Icon, PowerIcon } from "lucide-react";

import { preloadThreadPreviewMiniPlayer } from "../preview/ThreadPreviewMiniPlayerHost";
import { PanelTool } from "./PanelTools";

/** The row on top of an open device: which one it is, then what acts on the whole of it. */
export function DeviceViewTools(props: {
  readonly device: DeviceSummary;
  readonly hostKind: DeviceHostSummary["kind"] | undefined;
  readonly onFloat: () => void;
  readonly onPowerOff: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex shrink-0 items-center gap-0.5 text-nd-body" data-view-tools>
      <h2 className="flex min-w-0 flex-1 gap-1 px-1.5">
        <span className="truncate">{props.device.name}</span>
        <span className="shrink-0 text-nd-text-faint">{`· ${props.device.version}`}</span>
      </h2>
      <PanelTool
        label={gt`Float device over chat`}
        onPointerEnter={preloadThreadPreviewMiniPlayer}
        onFocus={preloadThreadPreviewMiniPlayer}
        onClick={props.onFloat}
      >
        <PictureInPicture2Icon />
      </PanelTool>
      <PanelTool
        label={props.hostKind === "simlock" ? gt`Return device to the pool` : gt`Power off device`}
        onClick={props.onPowerOff}
      >
        <PowerIcon />
      </PanelTool>
    </div>
  );
}
