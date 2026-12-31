import { markdownLinks, type MarkdownLinks } from "../../lib/markdownDocument";
import type { LinkBadgePlace, WebLink } from "./badgeTarget";

/** How a link was first drawn, which decides how it is drawn from then on. */
export interface FirstDrawn {
  /** Its author chose its text, so it is that text, underlined. */
  readonly isText: boolean;
  /** The name its badge had. */
  readonly name: string;
}

/** The link whose sheet is open. */
export interface OpenLink extends WebLink {
  readonly row: string;
  readonly href: string;
  readonly environmentId: LinkBadgePlace["environmentId"];
  /** Opens the page: a screen of the app when there is one, else the browser. */
  readonly follow: () => void;
}

/**
 * What the links of a conversation share. It lives as long as the list of messages, which unmounts
 * those out of view and keeps their height: a link that comes back is drawn as it was, whatever
 * Yunoo learned since.
 */
export class LinkBadgeFeed {
  readonly #drawn = new Map<string, FirstDrawn>();
  readonly #texts = new Map<string, MarkdownLinks>();
  readonly #listeners = new Set<() => void>();
  #open: OpenLink | null = null;

  firstDrawn(row: string, link: string, draw: () => FirstDrawn): FirstDrawn {
    const key = `${row} ${link}`;
    const known = this.#drawn.get(key);
    if (known !== undefined) return known;
    const first = draw();
    this.#drawn.set(key, first);
    return first;
  }

  /** The links of a text, read again only while it is being written. */
  linksOf(markdown: string, isWriting: boolean): MarkdownLinks {
    const known = this.#texts.get(markdown);
    if (known !== undefined) return known;
    const links = markdownLinks(markdown);
    if (!isWriting) this.#texts.set(markdown, links);
    return links;
  }

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly openLink = () => this.#open;

  /** The address of the open link of this message, whose badge is drawn pressed. */
  openHref(row: string): string | null {
    return this.#open?.row === row ? this.#open.href : null;
  }

  open(link: OpenLink | null) {
    this.#open = link;
    for (const listener of this.#listeners) listener();
  }
}
