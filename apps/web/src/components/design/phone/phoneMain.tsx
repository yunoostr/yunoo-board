/**
 * The drawing in the mobile app: built on its own (`apps/mobile/scripts/generate-design-view.mts`) and
 * put in a page that has no address and no network. The app talks to it through `YunooDesign`.
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";

import "../fonts/designFontFiles";
import { DRAWING_RULES } from "../export/drawingRules";
import { importedFontsOf } from "../fonts/fontsOfText";
import { keepImportedFont } from "../fonts/importedFonts";
import { keepImage } from "../images/imageStore";
import { PhoneDesign } from "./PhoneDesign";
import { phoneHost } from "./phoneHost";

/** What the page is made with, beside the fonts of this file. */
const styles = `${DRAWING_RULES}
html,body{height:100%;margin:0;overflow:hidden;background:transparent;-webkit-text-size-adjust:100%}
[data-design-phone]{position:fixed;inset:0;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
[data-design-phone]>div{position:absolute;top:0;left:0;width:0;height:0;transform-origin:0 0}
[data-design-phone]>div>*{pointer-events:none}`;

/** `nonce` is what the page lets a style sheet in with. */
export function start(root: HTMLElement, post: (message: string) => void, nonce: string) {
  const sheet = document.createElement("style");
  sheet.nonce = nonce;
  sheet.textContent = styles;
  document.head.append(sheet);
  const host = phoneHost(post, (asset, bytes) => {
    const elements = host.state().elements?.values() ?? [];
    const font = importedFontsOf(elements).find((each) => each.asset === asset);
    if (font === undefined) keepImage(asset, bytes);
    // One that cannot be drawn with leaves its text in the default font, as on the computer.
    else keepImportedFont(font, { bytes: bytes.buffer, mimeType: "font/woff2" }).catch(() => {});
  });
  createRoot(root).render(createElement(PhoneDesign, { host }));
  host.tell({ type: "started" });
  return host.receive;
}
