/** A link as its message wrote it. */
export interface WrittenLink {
  readonly text: string;
  readonly href: string;
}

/**
 * On a badge, whose name is Yunoo's. What works on the message's own text, such as thread find and
 * read aloud, reads the link from here instead of the name.
 */
export const writtenLinkAttributes = ({ text, href }: WrittenLink) => ({
  "data-link-text": text,
  "data-link-href": href,
});

export function writtenLinkOf(badge: HTMLElement): WrittenLink | null {
  const { linkText, linkHref } = badge.dataset;
  return linkText === undefined || linkHref === undefined
    ? null
    : { text: linkText, href: linkHref };
}

/** The first and last text of an element: a badge is highlighted whole. */
export function edgeTexts(element: HTMLElement): readonly [Text, Text] | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const first = walker.nextNode();
  let last = first;
  for (let node = first; node; node = walker.nextNode()) last = node;
  return first instanceof Text && last instanceof Text ? [first, last] : null;
}
