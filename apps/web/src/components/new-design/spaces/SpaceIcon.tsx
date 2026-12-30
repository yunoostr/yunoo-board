import type { ListedSpace } from "@yunoo/client-runtime/state/open-space";
import { SPACE_ICONS } from "@yunoo/contracts";
import {
  BookOpenIcon,
  BriefcaseIcon,
  CameraIcon,
  GraduationCapIcon,
  HeartIcon,
  HouseIcon,
  MusicIcon,
  PaletteIcon,
  PlaneIcon,
  SproutIcon,
} from "lucide-react";
import type { ReactElement } from "react";

import { cn } from "~/lib/utils";

const GLYPHS: Readonly<Record<(typeof SPACE_ICONS)[number], ReactElement>> = {
  house: <HouseIcon />,
  briefcase: <BriefcaseIcon />,
  book: <BookOpenIcon />,
  sprout: <SproutIcon />,
  camera: <CameraIcon />,
  graduation: <GraduationCapIcon />,
  heart: <HeartIcon />,
  music: <MusicIcon />,
  palette: <PaletteIcon />,
  plane: <PlaneIcon />,
};

/** The drawing of an icon; null for one from a newer version, which shows the letter instead. */
export function spaceGlyph(icon: string | null): ReactElement | null {
  const known = SPACE_ICONS.find((name) => name === icon);
  return known === undefined ? null : GLYPHS[known];
}

export const spaceLetter = (name: string) => ([...name.trim()][0] ?? "A").toLocaleUpperCase();

/** A space's picture: its icon on its color, or the first letter of its name. */
export function SpaceIcon({
  space,
  size,
}: {
  readonly space: Pick<ListedSpace, "name" | "color" | "icon">;
  /** Edge in px. */
  readonly size: number;
}) {
  const glyph = spaceGlyph(space.icon);
  return (
    <span
      aria-hidden
      data-space-icon
      className="grid shrink-0 place-items-center overflow-hidden leading-none font-semibold text-nd-space-mark"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.28,
        background: space.color,
        fontSize: size * 0.44,
      }}
    >
      {glyph === null ? (
        spaceLetter(space.name)
      ) : (
        <span
          className="grid [&>svg]:size-full"
          style={{ width: size * 0.52, height: size * 0.52 }}
        >
          {glyph}
        </span>
      )}
    </span>
  );
}

/** The name of a space over what it has, on a page that shows several. */
export function SpaceHeading(props: {
  readonly space: ListedSpace;
  readonly className?: string | undefined;
}) {
  return (
    <h2
      data-testid={`space-heading-${props.space.id}`}
      className={cn(
        "flex items-center gap-2 text-sm font-medium text-muted-foreground",
        props.className,
      )}
    >
      <SpaceIcon space={props.space} size={16} />
      <span className="min-w-0 truncate">{props.space.name}</span>
    </h2>
  );
}
