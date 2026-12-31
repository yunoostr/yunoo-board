import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { holdsDesignStates, isDesignComponent, isDesignCopy } from "@yunoo/shared/designCopies";
import { autoLayoutOf } from "@yunoo/shared/designLayout";
import { msg, type Msg } from "gt-react";
import {
  ComponentIcon,
  ContactIcon,
  DiamondIcon,
  FileIcon,
  FrameIcon,
  type IconComponent,
  MonitorIcon,
  RectangleHorizontalIcon,
  RectangleVerticalIcon,
  Rows3Icon,
  ScrollTextIcon,
  SmartphoneIcon,
  SquareIcon,
  TabletIcon,
  WatchIcon,
} from "~/icons";

interface DesignPreset {
  /** Kept with the frame; only its icon follows. */
  readonly id: string;
  readonly label: string | Msg;
  readonly icon: IconComponent;
  readonly width: number;
  readonly height: number;
  /** Shown in place of the size in pixels. */
  readonly paper?: string;
}

/** Paper is measured at 96 pixels an inch, as CSS does. */
export const DESIGN_PRESETS: ReadonlyArray<{
  readonly id: string;
  readonly title: DesignPreset["label"];
  readonly presets: ReadonlyArray<DesignPreset>;
}> = [
  {
    id: "screens",
    title: msg("Screens"),
    presets: [
      {
        id: "desktop",
        label: msg({ context: "screen format" })`Desktop`,
        icon: MonitorIcon,
        width: 1440,
        height: 900,
      },
      { id: "tablet", label: msg("Tablet"), icon: TabletIcon, width: 1112, height: 900 },
      { id: "phone", label: msg("Phone"), icon: SmartphoneIcon, width: 390, height: 844 },
      { id: "watch", label: msg("Watch"), icon: WatchIcon, width: 205, height: 251 },
    ],
  },
  {
    id: "images",
    title: msg("Images"),
    presets: [
      { id: "square", label: msg("Square"), icon: SquareIcon, width: 1080, height: 1080 },
      {
        id: "vertical",
        label: msg("Vertical"),
        icon: RectangleVerticalIcon,
        width: 1080,
        height: 1920,
      },
      {
        id: "wide",
        label: msg({ context: "image format" })`Wide`,
        icon: RectangleHorizontalIcon,
        width: 1200,
        height: 630,
      },
    ],
  },
  {
    id: "paper",
    title: msg("Paper"),
    presets: [
      {
        id: "poster",
        label: msg("Poster"),
        icon: ScrollTextIcon,
        width: 1123,
        height: 1587,
        paper: "A3",
      },
      {
        id: "sheet",
        label: msg({ context: "paper format" })`Sheet`,
        icon: FileIcon,
        width: 794,
        height: 1123,
        paper: "A4",
      },
      {
        id: "card",
        label: msg({ context: "paper format, a business card" })`Card`,
        icon: ContactIcon,
        width: 321,
        height: 208,
        paper: "85 × 55 mm",
      },
    ],
  },
];

const ICONS = new Map(
  DESIGN_PRESETS.flatMap(({ presets }) => presets.map(({ id, icon }) => [id, icon] as const)),
);

export const presetIcon = (preset: DesignProps[string] | undefined): IconComponent =>
  (typeof preset === "string" ? ICONS.get(preset) : undefined) ?? FrameIcon;

/** A component, a copy, and a frame that lays out what it holds have icons of their own. */
export const frameIcon = (frame: Pick<DesignElement, "type" | "props">): IconComponent => {
  if (isDesignComponent(frame) || holdsDesignStates(frame)) return ComponentIcon;
  if (isDesignCopy(frame)) return DiamondIcon;
  return autoLayoutOf(frame) === null ? presetIcon(frame.props.preset) : Rows3Icon;
};
