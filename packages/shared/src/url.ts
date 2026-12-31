// `URL.parse` and `URL.canParse` are missing before Safari 17/18, and client code ships unpolyfilled.
export function parseUrl(value: string, base?: string): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

/** The longest address a card of a chat keeps. */
const LONGEST_PAGE_ADDRESS = 4096;

/**
 * The page an address leads to: a place in a page is not another one, unless its address is how a
 * site tells its pages apart. Null for what no card can lead to.
 */
export function pageAddress(address: string | null): URL | null {
  if (address === null || address.length > LONGEST_PAGE_ADDRESS) return null;
  const url = parseUrl(address);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  // A name and a password belong in no chat.
  url.username = "";
  url.password = "";
  if (!/^#!?\//.test(url.hash)) url.hash = "";
  return url;
}
