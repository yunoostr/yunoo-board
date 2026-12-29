// Composes the App Store captures: title, raw simulator capture in a device frame, and bot faces.
// Usage: node apps/mobile/store/render.mjs [--ipad] [en|fr ...]   (default: both languages)
// Reads raw/<lang>/*.png and writes final/<lang>/*.png at 1320×2868; with --ipad, both are under
// <lang>/ipad/ and the finals are 2064×2752.

import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  BADGE_CIRCLE,
  BADGE_CUTOUT,
  BADGE_SYMBOLS,
  BADGES,
  INK,
} from "../../../packages/client-runtime/src/bouille/drawing.ts";
import {
  drawFigure,
  FIGURE_EYE,
  FIGURE_GLEAM_STROKE,
  FIGURE_SHUT_EYE_STROKE,
  figureBadge,
  restingBody,
} from "../../../packages/client-runtime/src/bouille/figure.ts";
import { YUNOO_COLORS } from "../../../packages/contracts/src/bots.ts";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const REPO = NodePath.resolve(HERE, "../../..");
const requireFrom = (pkg) => NodeModule.createRequire(NodePath.join(REPO, pkg, "package.json"));
const { chromium } = requireFrom("scripts")("playwright-core");
const { PNG } = requireFrom("scripts")("pngjs");
const INTER = NodePath.join(
  NodePath.dirname(requireFrom("apps/web").resolve("@fontsource-variable/inter")),
  "files/inter-latin-wght-normal.woff2",
);
const PASTILLE = NodeFS.readFileSync(
  NodePath.join(REPO, "apps/web/src/assets/yunoo-mark-small.svg"),
  "utf8",
);
const IPAD = process.argv.includes("--ipad");
const WIDTH = IPAD ? 2064 : 1320;
const HEIGHT = IPAD ? 2752 : 2868;
const SUBDIR = IPAD ? "ipad" : "";

const [BLUE, TEAL, ORANGE, PINK, VIOLET, GREEN, RED, CREAM] = YUNOO_COLORS;

const kebab = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const attrs = (props) =>
  Object.entries(props)
    .map(([key, value]) => `${kebab(key)}="${value}"`)
    .join(" ");
const shapes = (list) => list.map((shape) => `<${shape.tag} ${attrs(shape.props)}/>`).join("");

let faces = 0;

/** An accessory over its rim, as in the app. */
const worn = (object, rim) =>
  `<g transform="${object.transform ?? ""}"><g fill="${rim}" stroke="${rim}" stroke-width="${object.rim?.width}" stroke-linecap="round" stroke-linejoin="round">${shapes(object.rim?.shapes ?? [])}</g>${shapes(object.shapes)}</g>`;

/** A bot face as SVG: `state` is idle, working, waiting or done, as in the app. */
function bouille({ color, accessory, state, size }) {
  const figure = drawFigure({ form: "round", color, accessory, state, size });
  const body = restingBody("round", state);
  const eyes = figure.eyes.map((eye) =>
    state === "done"
      ? `<path d="${eye.shut}" fill="none" ${attrs(FIGURE_SHUT_EYE_STROKE)}/>`
      : `<g transform="${eye.open}"><ellipse rx="${FIGURE_EYE.rx}" ry="${FIGURE_EYE.ry}" fill="${INK}"/><circle ${attrs(FIGURE_EYE.glint)} fill="#fff"/></g>`,
  );
  const face = [
    `<path d="${body.shadow}" fill="${figure.shade}"${figure.edge === null ? "" : ` stroke="${figure.edge}" stroke-width="2.6"`}/>`,
    `<path d="${body.light}" fill="${figure.color}"/>`,
    `<path d="${body.gleam}" fill="none" ${attrs(FIGURE_GLEAM_STROKE)}/>`,
    shapes(figure.accessory?.behind ?? []),
    ...figure.cheeks.map((cheek) => `<ellipse ${attrs(cheek)} fill="${figure.blush}"/>`),
    ...eyes,
    ...(figure.accessory?.objects ?? []).map((object) => worn(object, figure.rim)),
  ].join("");
  if (state === "idle") return face;
  // The face is cut around the badge, as in the app.
  const cut = `cut-${++faces}`;
  const area = attrs(BADGE_CUTOUT.area);
  const badge = figureBadge(size);
  return `<mask id="${cut}" maskUnits="userSpaceOnUse" ${area}><rect ${area} fill="#fff"/><circle ${attrs(badge.cutout)} fill="#000"/></mask><g mask="url(#${cut})">${face}</g><g transform="${badge.transform ?? ""}"><circle ${attrs(BADGE_CIRCLE)} fill="${BADGES[state]}"/>${shapes(BADGE_SYMBOLS[state])}</g>`;
}

/** The bot colour mixed with white, for backgrounds. */
const pastel = (hex, amount) =>
  `#${[1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
    .map((v) => Math.round(v + (255 - v) * amount))
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;

const blob = (color, style) =>
  `<svg class="deco" style="${style}" viewBox="0 0 100 100"><path d="${restingBody("round", "idle").shadow}" fill="${color}"/></svg>`;
const disc = (color, style) =>
  `<div class="deco" style="border-radius:50%;background:${color};${style}"></div>`;

const MILO = { color: BLUE, accessory: "headphones" };
const JUNO = { color: PINK, accessory: "glasses" };
const KIKI = { color: VIOLET, accessory: "magnifier" };
const OTTO = { color: TEAL, accessory: "hardhat" };
const LOU = { color: ORANGE, accessory: "beret" };
const PIP = { color: GREEN, accessory: "hardhat" };
const NOVA = { color: CREAM, accessory: "glasses" };

// Faces stick out of the phone's edges, never over the screen's content.
// Each is [bot, state, size, left, top, rotation].
const CAPTURES = [
  {
    name: "01-bots",
    color: BLUE,
    logo: true,
    titles: { en: "Your coding bots, in your pocket.", fr: "Vos bots de code, dans votre poche." },
    deco: (c) => blob(pastel(c, 0.6), "width:1815px;left:-250px;bottom:-330px"),
    faces: [
      [MILO, "working", 440, -230, 1350, -14],
      [JUNO, "waiting", 220, 1080, 1600, 12],
      [OTTO, "done", 230, 1090, 2250, -8],
      [LOU, "idle", 300, -120, 2350, 10],
    ],
  },
  {
    name: "02-decision",
    color: PINK,
    titles: { en: "Say yes, and it merges.", fr: "Un oui, et ça merge." },
    deco: (c) => disc(pastel(c, 0.55), "left:-220px;top:1100px;width:1760px;height:1760px"),
    faces: [
      [JUNO, "waiting", 500, -270, 1450, 12],
      [OTTO, "done", 220, 1095, 2150, -10],
    ],
  },
  {
    name: "03-working",
    color: TEAL,
    titles: { en: "Watch them work, live.", fr: "Regardez-les travailler." },
    deco: (c) =>
      disc(pastel(c, 0.5), "left:-30%;right:-30%;bottom:-770px;height:1815px;border-radius:50%"),
    faces: [
      [MILO, "working", 500, -270, 1450, 10],
      [NOVA, "working", 220, 1098, 1700, 14],
    ],
  },
  {
    name: "04-inbox",
    color: ORANGE,
    titles: {
      en: "All their questions in one place.",
      fr: "Toutes leurs questions au même endroit.",
    },
    deco: (c) =>
      blob(pastel(c, 0.55), "width:1100px;right:-385px;top:825px;transform:rotate(20deg)") +
      blob(pastel(c, 0.4), "width:880px;left:-385px;bottom:-165px;transform:rotate(-15deg)"),
    faces: [
      [KIKI, "waiting", 480, -255, 2150, -8],
      [PIP, "waiting", 240, 1088, 2250, 16],
    ],
  },
  {
    name: "05-environments",
    color: VIOLET,
    titles: {
      en: "Your Mac and your VPS, one screen.",
      fr: "Votre Mac et votre VPS, un seul écran.",
    },
    deco: (c) =>
      [
        [-165, 935, 660],
        [880, 770, 605],
        [220, 2090, 495],
        [1045, 2200, 385],
      ]
        .map(([x, y, s]) =>
          disc(pastel(c, 0.55), `left:${x}px;top:${y}px;width:${s}px;height:${s}px`),
        )
        .join(""),
    faces: [
      [OTTO, "idle", 300, 200, 690, -12],
      [NOVA, "idle", 300, 820, 690, 12],
    ],
  },
  {
    name: "06-add-environment",
    color: GREEN,
    titles: {
      en: "Scan a QR code, and you're connected.",
      fr: "Un QR à scanner, et c'est branché.",
    },
    deco: (c) =>
      `<div class="deco" style="left:-20%;right:-20%;top:1320px;bottom:-220px;border-radius:660px 660px 0 0;background:${pastel(c, 0.5)}"></div>`,
    faces: [
      [LOU, "done", 280, 1030, 1070, -10],
      [MILO, "idle", 300, -90, 2300, -12],
    ],
  },
  {
    // A bot's main chat: the iPad shows it in 01-bots, next to the list.
    name: "08-main-chat",
    color: BLUE,
    titles: {
      en: "Talk to each bot in its own chat.",
      fr: "Parlez à chaque bot dans son chat.",
    },
    deco: (c) => disc(pastel(c, 0.55), "left:-260px;top:1150px;width:1840px;height:1840px"),
    faces: [
      [MILO, "working", 480, -270, 1400, 10],
      [OTTO, "done", 220, 1095, 2250, -10],
    ],
  },
  {
    // The bot's sheet over its main chat.
    name: "07-bot-sheet",
    color: RED,
    titles: {
      en: "A bot's threads, at a glance.",
      fr: "Les fils d'un bot, d'un coup d'œil.",
    },
    deco: (c) =>
      blob(pastel(c, 0.55), "width:1100px;left:-385px;top:880px;transform:rotate(-12deg)") +
      blob(pastel(c, 0.45), "width:880px;right:-330px;bottom:-165px;transform:rotate(18deg)"),
    faces: [
      [MILO, "working", 480, -260, 1450, -10],
      [JUNO, "waiting", 230, 1090, 2200, 12],
    ],
  },
];

// The iPad's layout: the same titles and colours, the tablet frame lower, faces on the side margins.
// Each face is [bot, state, size, left, top, rotation].
const IPAD_LAYOUT = {
  "01-bots": {
    // An iPad does not go in a pocket.
    titles: {
      en: "Your coding bots, wherever you are.",
      fr: "Vos bots de code, partout avec vous.",
    },
    deco: (c) => blob(pastel(c, 0.6), "width:2400px;left:-380px;bottom:-560px"),
    faces: [
      [MILO, "working", 400, -240, 1500, -14],
      [JUNO, "waiting", 250, 1870, 1700, 12],
      [OTTO, "done", 260, 1880, 2250, -8],
    ],
  },
  "02-decision": {
    deco: (c) => disc(pastel(c, 0.55), "left:-300px;top:1250px;width:2500px;height:2500px"),
    faces: [
      [JUNO, "waiting", 430, -260, 1500, 12],
      [OTTO, "done", 250, 1880, 2200, -10],
    ],
  },
  "03-working": {
    deco: (c) =>
      disc(pastel(c, 0.5), "left:-30%;right:-30%;bottom:-1000px;height:2300px;border-radius:50%"),
    faces: [
      [MILO, "working", 430, -260, 1500, 10],
      [NOVA, "working", 250, 1880, 1750, 14],
    ],
  },
  "04-inbox": {
    deco: (c) =>
      blob(pastel(c, 0.55), "width:1500px;right:-520px;top:1000px;transform:rotate(20deg)") +
      blob(pastel(c, 0.4), "width:1200px;left:-520px;bottom:-250px;transform:rotate(-15deg)"),
    faces: [
      [KIKI, "waiting", 420, -250, 2150, -8],
      [PIP, "waiting", 260, 1870, 2250, 16],
    ],
  },
  "05-environments": {
    deco: (c) =>
      [
        [-220, 1100, 900],
        [1400, 950, 820],
        [300, 2250, 640],
        [1650, 2300, 520],
      ]
        .map(([x, y, size]) =>
          disc(pastel(c, 0.55), `left:${x}px;top:${y}px;width:${size}px;height:${size}px`),
        )
        .join(""),
    faces: [
      [OTTO, "idle", 280, 10, 900, -12],
      [NOVA, "idle", 280, 1776, 900, 12],
    ],
  },
  "07-bot-sheet": {
    deco: (c) =>
      blob(pastel(c, 0.55), "width:1500px;left:-520px;top:1100px;transform:rotate(-12deg)") +
      blob(pastel(c, 0.45), "width:1100px;right:-450px;bottom:-200px;transform:rotate(18deg)"),
    faces: [
      [MILO, "working", 430, -260, 1500, -10],
      [JUNO, "waiting", 250, 1880, 2150, 12],
    ],
  },
  "06-add-environment": {
    deco: (c) =>
      `<div class="deco" style="left:-20%;right:-20%;top:1500px;bottom:-300px;border-radius:900px 900px 0 0;background:${pastel(c, 0.5)}"></div>`,
    faces: [
      [LOU, "done", 270, 1840, 1250, -10],
      [MILO, "idle", 300, -170, 2300, -12],
    ],
  },
};

function slideHtml(capture, lang) {
  const raw = NodePath.join(HERE, "raw", lang, SUBDIR, `${capture.name}.png`);
  const screen = `data:image/png;base64,${NodeFS.readFileSync(raw).toString("base64")}`;
  const layout = IPAD ? IPAD_LAYOUT[capture.name] : capture;
  // At the iPad's width, a balanced title would break a hyphenated word in two.
  const title = IPAD
    ? (layout.titles ?? capture.titles)[lang].replace(
        /\S+-\S+/g,
        '<span style="white-space:nowrap">$&</span>',
      )
    : capture.titles[lang];
  const logo = capture.logo ? `<div class="logo">${PASTILLE}Yunoo</div>` : "";
  const faces = layout.faces
    .map(
      ([bot, state, size, left, top, rotation]) =>
        `<svg class="bouille" viewBox="0 0 100 100" overflow="visible" style="width:${size}px;left:${left}px;top:${top}px;transform:rotate(${rotation}deg)">${bouille({ ...bot, state, size })}</svg>`,
    )
    .join("");
  return `${layout.deco(capture.color)}<div class="top">${logo}<h1>${title}</h1></div><div class="phone"><img src="${screen}"></div>${faces}`;
}

const requested = process.argv.slice(2).filter((arg) => arg !== "--ipad");
const langs = requested.length > 0 ? requested : ["en", "fr"];
const template = NodeFS.readFileSync(NodePath.join(HERE, "template.html"), "utf8").replace(
  "{{INTER}}",
  `data:font/woff2;base64,${NodeFS.readFileSync(INTER).toString("base64")}`,
);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  await page.setContent(template);
  await page.evaluate(
    ([width, height, ipad]) => {
      document.documentElement.style.setProperty("--w", `${width}px`);
      document.documentElement.style.setProperty("--h", `${height}px`);
      document.getElementById("slide").classList.toggle("ipad", ipad);
    },
    [WIDTH, HEIGHT, IPAD],
  );
  for (const lang of langs) {
    const out = NodePath.join(HERE, "final", lang, SUBDIR);
    NodeFS.mkdirSync(out, { recursive: true });
    for (const capture of CAPTURES) {
      if (!NodeFS.existsSync(NodePath.join(HERE, "raw", lang, SUBDIR, `${capture.name}.png`))) {
        console.warn(`skipped ${lang}/${capture.name}: no raw capture`);
        continue;
      }
      await page.evaluate(
        ([html, background]) => {
          const slide = document.getElementById("slide");
          slide.innerHTML = html;
          slide.style.background = background;
        },
        [slideHtml(capture, lang), pastel(capture.color, 0.82)],
      );
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => [...document.images].every((image) => image.complete));
      const png = await page.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
      // App Store Connect wants 8-bit RGB without alpha, as scripts/mobile-showcase.ts writes them.
      const rgb = PNG.sync.write(PNG.sync.read(png), { colorType: 2, inputHasAlpha: true });
      NodeFS.writeFileSync(NodePath.join(out, `${capture.name}.png`), rgb);
      console.log(NodePath.relative(HERE, NodePath.join(out, `${capture.name}.png`)));
    }
  }
} finally {
  await browser.close();
}
