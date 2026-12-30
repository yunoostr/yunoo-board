import IconBook from "@tabler/icons-react-native/IconBook";
import IconBriefcase from "@tabler/icons-react-native/IconBriefcase";
import IconCamera from "@tabler/icons-react-native/IconCamera";
import IconHeart from "@tabler/icons-react-native/IconHeart";
import IconHome from "@tabler/icons-react-native/IconHome";
import IconMusic from "@tabler/icons-react-native/IconMusic";
import IconPalette from "@tabler/icons-react-native/IconPalette";
import IconPlane from "@tabler/icons-react-native/IconPlane";
import IconSchool from "@tabler/icons-react-native/IconSchool";
import IconSeedling from "@tabler/icons-react-native/IconSeedling";
import IconStack2 from "@tabler/icons-react-native/IconStack2";
import IconTriangleSquareCircle from "@tabler/icons-react-native/IconTriangleSquareCircle";
import type { Icon } from "@tabler/icons-react-native/types";
import type { ListedSpace } from "@yunoo/client-runtime/state/open-space";
import { SPACE_ICONS } from "@yunoo/contracts";
import { Image } from "expo-image";
import { useState } from "react";
import { type ColorValue, View } from "react-native";
import { withUniwind } from "uniwind";

import { YUNOO_BRAND_MARK_SOURCE } from "../../components/brandAssets";
import { AppText } from "../../components/ui/AppText";
import { useAssetUrl, useSpaceImageUrl } from "../../state/assets";
import { ND } from "../metrics";

export type SpaceIconName = (typeof SPACE_ICONS)[number];

/** `spaces`: the spaces themselves, in a menu. `all`: every one of them at once. */
type SpaceGlyphName = SpaceIconName | "spaces" | "all";

const GLYPHS: Readonly<Record<SpaceGlyphName, Icon>> = {
  spaces: IconTriangleSquareCircle,
  all: IconStack2,
  house: IconHome,
  briefcase: IconBriefcase,
  book: IconBook,
  sprout: IconSeedling,
  camera: IconCamera,
  graduation: IconSchool,
  heart: IconHeart,
  music: IconMusic,
  palette: IconPalette,
  plane: IconPlane,
};

/** On every color a space can have, in both themes. */
const MARK = "#fbeee3";
const AWAY_COLOR = "#6b6b6b";

/** The icon of a space when this version knows it; one that is newer shows the letter instead. */
export const knownSpaceIcon = (icon: string | null): SpaceIconName | null =>
  SPACE_ICONS.find((name) => name === icon) ?? null;

export const spaceLetter = (name: string) => ([...name.trim()][0] ?? "A").toLocaleUpperCase();

export const SpaceGlyph = withUniwind(
  function SpaceGlyph(props: {
    readonly icon: SpaceGlyphName;
    readonly size: number;
    readonly color?: ColorValue;
  }) {
    const Glyph = GLYPHS[props.icon];
    return (
      <Glyph
        size={props.size}
        color={props.color}
        // Tabler scales the stroke with the icon; this keeps the one of the design.
        strokeWidth={(ND.iconStroke * 24) / props.size}
      />
    );
  },
  { color: { fromClassName: "colorClassName", styleProperty: "accentColor" } },
);

/** The corners of a space's picture, as a part of its edge. */
export const SPACE_IMAGE_RADIUS = 0.28;
const corner = (size: number) => Math.round(size * SPACE_IMAGE_RADIUS);

type PicturedSpace = Pick<
  ListedSpace,
  "name" | "color" | "icon" | "image" | "imageAt" | "environmentId"
>;

/** A space's picture: its image, its icon on its color, or the first letter of its name. */
export function SpaceImage(props: {
  readonly space: PicturedSpace;
  readonly size: number;
  /** Every machine that holds it is away: it turns gray. */
  readonly away?: boolean;
}) {
  const { space, size, away = false } = props;
  const url = useSpaceImageUrl(space.imageAt ?? space.environmentId, space.image);
  // Its icon holds the place until the image is there.
  return url === null ? (
    <SpaceMark space={space} size={size} away={away} />
  ) : (
    <SpacePicture uri={url} size={size} away={away} />
  );
}

/** A space's image drawn large, sharper than the copy kept on this device once it answers. */
export function LargeSpaceImage(props: { readonly space: PicturedSpace; readonly size: number }) {
  const { image } = props.space;
  const imageAt = props.space.imageAt ?? props.space.environmentId;
  const whole = useAssetUrl(
    image === undefined ? null : imageAt,
    image === undefined ? null : { _tag: "space-image", image },
  );
  const [shown, setShown] = useState<string | null>(null);
  return (
    <View style={{ width: props.size, height: props.size }}>
      {whole !== null && shown === whole ? null : <SpaceImage {...props} />}
      {whole === null ? null : (
        <View className="absolute inset-0">
          <SpacePicture uri={whole} size={props.size} onLoad={() => setShown(whole)} />
        </View>
      )}
    </View>
  );
}

export function SpacePicture(props: {
  readonly uri: string;
  readonly size: number;
  readonly away?: boolean;
  readonly onLoad?: () => void;
}) {
  const { size, away = false } = props;
  return (
    <Image
      source={props.uri}
      contentFit="cover"
      // What this device keeps of an environment leaves with it: nothing more goes on the disk.
      cachePolicy="memory"
      accessible={false}
      accessibilityIgnoresInvertColors
      {...(props.onLoad === undefined ? {} : { onLoad: props.onLoad })}
      style={{
        width: size,
        height: size,
        borderRadius: corner(size),
        opacity: away ? 0.5 : 1,
      }}
    />
  );
}

/** What a space without an image shows. */
export function SpaceMark(props: {
  readonly space: Pick<ListedSpace, "name" | "color" | "icon">;
  readonly size: number;
  /** Every machine that holds it is away: it turns gray. */
  readonly away?: boolean;
}) {
  const { space, size, away = false } = props;
  const icon = knownSpaceIcon(space.icon);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="items-center justify-center overflow-hidden"
      style={{
        width: size,
        height: size,
        borderRadius: corner(size),
        backgroundColor: away ? AWAY_COLOR : space.color,
        opacity: away ? 0.5 : 1,
      }}
    >
      {icon === null ? (
        <AppText
          allowFontScaling={false}
          className="font-yunoo-bold font-semibold"
          style={{ color: MARK, fontSize: size * 0.44, lineHeight: size * 0.56 }}
        >
          {spaceLetter(space.name)}
        </AppText>
      ) : (
        <SpaceGlyph icon={icon} size={Math.round(size * 0.55)} color={MARK} />
      )}
    </View>
  );
}

/** In place of a space's picture: all of them at once, or Yunoo's while there is only one. */
export function NoSpaceImage(props: { readonly all: boolean; readonly size: number }) {
  const { size } = props;
  const box = { width: size, height: size, borderRadius: corner(size) };
  return props.all ? (
    <View className="items-center justify-center bg-nd-bubble" style={box}>
      <SpaceGlyph icon="all" size={20} colorClassName="accent-nd-text" />
    </View>
  ) : (
    <Image source={YUNOO_BRAND_MARK_SOURCE} accessibilityIgnoresInvertColors style={box} />
  );
}
