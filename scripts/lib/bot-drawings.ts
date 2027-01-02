const INK = "#121318";
const CHEEK = "#ff8fb1";

const BODY = "M50 16 C77 16 92 36 92 58 C92 80 74 91 50 91 C26 91 8 80 8 58 C8 36 23 16 50 16 Z";

// One silhouette and colour per role.
export const ROLES = [
  { name: "arthur", color: "#38a8f5", body: `<path d="${BODY}"/>` },
  {
    name: "thomas",
    color: "#8b5cf6",
    body: '<rect x="10" y="18" width="80" height="74" rx="24" transform="rotate(-6 50 55)"/>',
  },
  {
    name: "etienne",
    color: "#22b39a",
    body: '<path d="M8 84 C8 42 27 20 50 20 C73 20 92 42 92 84 Q92 91 85 91 H15 Q8 91 8 84 Z"/>',
  },
  {
    name: "camille",
    color: "#f0609e",
    body: '<path d="M50 6 C60 20 90 38 90 62 C90 82 72 93 50 93 C28 93 10 82 10 62 C10 38 40 20 50 6 Z"/>',
  },
  {
    name: "lea",
    color: "#f08a3c",
    body: '<rect x="2" y="29" width="96" height="56" rx="28" transform="rotate(-8 50 57)"/>',
  },
  {
    name: "hugo",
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

export const botMarkup = (role: (typeof ROLES)[number], x: number, y: number, scale: number) =>
  `<g transform="translate(${x} ${y}) scale(${scale})"><g fill="${role.color}">${role.body}</g>${FACE}</g>`;
