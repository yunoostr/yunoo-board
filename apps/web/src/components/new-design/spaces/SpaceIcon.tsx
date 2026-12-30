import { useAtomValue } from "@effect/atom-react";
import type { ListedSpace } from "@yunoo/client-runtime/state/open-space";
import { SPACE_ICONS, type SpaceImage } from "@yunoo/contracts";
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
import { spaceImageUrlAtom } from "~/state/assets";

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

/** The corners of a space's picture, as a part of its edge. */
export const SPACE_ICON_RADIUS = 0.28;

interface SpaceIconProps {
  readonly space: Pick<
    ListedSpace,
    "name" | "color" | "icon" | "image" | "imageAt" | "environmentId"
  >;
  /** Edge in px. */
  readonly size: number;
}

/** A space's picture: its image, its icon on its color, or the first letter of its name. */
export function SpaceIcon({ space, size }: SpaceIconProps) {
  return space.image === undefined ? (
    <SpaceMark space={space} size={size} />
  ) : (
    <LoadedImage space={space} size={size} image={space.image} />
  );
}

function LoadedImage({ image, ...props }: SpaceIconProps & { readonly image: SpaceImage }) {
  const environmentId = props.space.imageAt ?? props.space.environmentId;
  const url = useAtomValue(spaceImageUrlAtom({ environmentId, spaceImage: image }));
  // Its icon holds the place until the image is there.
  return url === null ? <SpaceMark {...props} /> : <SpacePicture url={url} size={props.size} />;
}

export function SpacePicture({ url, size }: { readonly url: string; readonly size: number }) {
  return (
    <img
      src={url}
      alt=""
      aria-hidden
      data-space-icon
      draggable={false}
      className="shrink-0 object-cover"
      style={{ width: size, height: size, borderRadius: size * SPACE_ICON_RADIUS }}
    />
  );
}

/** What a space without an image shows. */
export function SpaceMark({
  space,
  size,
}: {
  readonly space: Pick<ListedSpace, "name" | "color" | "icon">;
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
        borderRadius: size * SPACE_ICON_RADIUS,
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
