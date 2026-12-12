// The Pastille drawn per release channel: a colour and an accessory. The accessories are the
// ones of apps/web/src/components/bots/Bouille.tsx, fitted to the Pastille's square.

export const MARK_BLUE = "#5b7cf6";
const INK = "#121318";

export type ChannelIconName = "production" | "development" | "nightly" | "nitro";
export type Accessory = "hardhat" | "magnifier" | "headphones";

export interface ChannelIcon {
  readonly color: string;
  readonly accessory: Accessory | undefined;
}

export const CHANNEL_ICONS = {
  production: { color: MARK_BLUE, accessory: undefined },
  development: { color: "#3fb8a1", accessory: "hardhat" },
  nightly: { color: "#8b5cf6", accessory: "magnifier" },
  nitro: { color: "#f08a3c", accessory: "headphones" },
} as const satisfies Record<ChannelIconName, ChannelIcon>;

// Coordinates are those of yunoo-mark.svg (100 x 100).
export const FACE_MARKUP =
  `<ellipse cx="31" cy="55" rx="10.8" ry="16" fill="${INK}"/>` +
  `<ellipse cx="69" cy="55" rx="10.8" ry="16" fill="${INK}"/>` +
  `<circle cx="27.6" cy="48.7" r="3.2" fill="#fff"/><circle cx="65.6" cy="48.7" r="3.2" fill="#fff"/>` +
  `<ellipse cx="14" cy="75" rx="8.6" ry="4.8" fill="#ff8fb1"/><ellipse cx="86" cy="75" rx="8.6" ry="4.8" fill="#ff8fb1"/>`;

const RIM = `stroke="#fff" stroke-opacity=".35" stroke-width=".8"`;

export const ACCESSORY_MARKUP = {
  hardhat:
    `<path d="M17 31 Q19 3 50 3 Q81 3 83 31Z" fill="#f5c542"/>` +
    `<rect x="10" y="27" width="80" height="8" rx="4" fill="#dfab22"/>` +
    `<rect x="46" y="3.5" width="8" height="22" rx="3.2" fill="#e8b628"/>`,
  headphones:
    `<path d="M9 52 Q9 9 50 9 Q91 9 91 52" fill="none" stroke="#1d1d22" stroke-width="5.5" stroke-linecap="round"/>` +
    `<rect x="3" y="44" width="13" height="22" rx="6.5" fill="#2c2c33" ${RIM}/>` +
    `<rect x="84" y="44" width="13" height="22" rx="6.5" fill="#2c2c33" ${RIM}/>`,
  magnifier:
    `<path d="M77.7 84.7 L81 88" stroke="#141418" stroke-width="4.5" stroke-linecap="round"/>` +
    `<circle cx="72" cy="79" r="8" fill="#fff" fill-opacity=".25" stroke="#141418" stroke-width="3.2"/>`,
} as const satisfies Record<Accessory, string>;

const SVG_NS = `xmlns="http://www.w3.org/2000/svg"`;

export const accessoryMarkup = (icon: ChannelIcon) =>
  icon.accessory ? ACCESSORY_MARKUP[icon.accessory] : "";

/** An Icon Composer layer: the 100-unit drawing at 128 pt, so scale 8 fills the 1024 canvas. */
export const layerSvg = (markup: string) =>
  `<svg width="128" height="128" viewBox="0 0 100 100" fill="none" ${SVG_NS}>${markup}</svg>\n`;

const srgb = (hex: string) =>
  `srgb:${[1, 3, 5].map((i) => (Number.parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5)).join(",")},1.00000`;

/** Icon Composer has no way to opt out of the system's tinted appearance. */
export const iconComposerJson = (icon: ChannelIcon) => {
  const layer = (image: string, name: string) => ({
    "image-name": image,
    name,
    position: { scale: 8, "translation-in-points": [0, 0] },
  });
  const fill = { solid: srgb(icon.color) };
  // Matches the formatter, which keeps short arrays of numbers and strings on one line.
  const inlineArrays = (json: string) =>
    json.replace(
      /\[\s*([^[\]{}]*?)\s*\]/g,
      (_, items: string) => `[${items.replace(/\s*\n\s*/g, " ")}]`,
    );
  return `${inlineArrays(
    JSON.stringify(
      {
        "fill-specializations": [{ value: fill }, { appearance: "dark", value: fill }],
        groups: [
          {
            layers: [
              ...(icon.accessory ? [layer("accessory.svg", "Accessory")] : []),
              layer("face.svg", "Face"),
            ],
            shadow: { kind: "neutral", opacity: 0.5 },
            translucency: { enabled: false, value: 0.5 },
          },
        ],
        "supported-platforms": { circles: ["watchOS"], squares: "shared" },
      },
      null,
      2,
    ),
  )}\n`;
};

/** The whole mark at 100 x 100: a rounded square, the face and the accessory. */
export const markSvg = (icon: ChannelIcon, square: boolean) =>
  `<svg ${SVG_NS} viewBox="0 0 100 100"><rect width="100" height="100"${square ? "" : ` rx="22.5"`} fill="${icon.color}"/>${FACE_MARKUP}${accessoryMarkup(icon)}</svg>`;
