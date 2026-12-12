const INK = "#121318";
const CHEEK = "#ff8fb1";

const BODY = "M50 16 C77 16 92 36 92 58 C92 80 74 91 50 91 C26 91 8 80 8 58 C8 36 23 16 50 16 Z";

// One silhouette and colour per role, same drawings as the site's bouilles.
const ROLES = [
  { color: "#38a8f5", body: `<path d="${BODY}"/>` },
  {
    color: "#8b5cf6",
    body: '<rect x="10" y="18" width="80" height="74" rx="24" transform="rotate(-6 50 55)"/>',
  },
  {
    color: "#22b39a",
    body: '<path d="M8 84 C8 42 27 20 50 20 C73 20 92 42 92 84 Q92 91 85 91 H15 Q8 91 8 84 Z"/>',
  },
  {
    color: "#f0609e",
    body: '<path d="M50 6 C60 20 90 38 90 62 C90 82 72 93 50 93 C28 93 10 82 10 62 C10 38 40 20 50 6 Z"/>',
  },
  {
    color: "#f08a3c",
    body: '<rect x="2" y="29" width="96" height="56" rx="28" transform="rotate(-8 50 57)"/>',
  },
  {
    color: "#e9e4da",
    body: '<circle cx="33" cy="40" r="22"/><circle cx="67" cy="40" r="22"/><circle cx="33" cy="72" r="21"/><circle cx="67" cy="72" r="21"/><rect x="30" y="38" width="40" height="36"/>',
  },
] as const;

const FACE =
  [37, 63]
    .map(
      (x) =>
        `<ellipse cx="${x}" cy="55" rx="5.7" ry="8.4" fill="${INK}"/><circle cx="${x - 1.8}" cy="51.7" r="1.7" fill="#fff"/>`,
    )
    .join("") +
  `<ellipse cx="23" cy="70" rx="4.5" ry="2.5" fill="${CHEEK}" opacity=".9"/><ellipse cx="77" cy="70" rx="4.5" ry="2.5" fill="${CHEEK}" opacity=".9"/>`;

export const SOCIAL_CARD_SIZE = { width: 1200, height: 630 } as const;

export function socialCardSvg(markSvg: string) {
  const mark = markSvg.replace(
    /<svg[^>]*>/,
    '<svg x="80" y="72" width="104" height="104" viewBox="0 0 100 100">',
  );
  const bots = ROLES.map(
    (role, index) =>
      `<g transform="translate(${80 + index * 176} 250) scale(1.4)"><g fill="${role.color}">${role.body}</g>${FACE}</g>`,
  ).join("");
  // Text uses system fonts, so regenerate on a Mac and do not expect byte-identical output elsewhere.
  const font = 'font-family="Helvetica Neue, Helvetica, Arial, sans-serif" fill="#f4f4f5"';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="4" seed="7"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .07 0"/></filter>
<radialGradient id="glow" cx="50%" cy="0%" r="75%"><stop offset="0" stop-color="#5b7cf6" stop-opacity=".16"/><stop offset="1" stop-color="#5b7cf6" stop-opacity="0"/></radialGradient></defs>
<rect width="1200" height="630" fill="#121212"/><rect width="1200" height="630" fill="url(#glow)"/><rect width="1200" height="630" filter="url(#grain)"/>
${mark}
<text x="204" y="150" ${font} font-size="72" font-weight="700" letter-spacing="-2">yunoo</text>
${bots}
<text x="80" y="540" ${font} font-size="46" font-weight="600" letter-spacing="-1">Hand them an issue at nine. Read the PR at six.</text>
</svg>`;
}
