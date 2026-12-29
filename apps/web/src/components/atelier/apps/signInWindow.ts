import { APP_SIGN_IN_HOSTS } from "@yunoo/contracts";

import { ensureLocalApi } from "~/localApi";

/** Only Composio's own sign-in pages are opened, whatever the server sends. */
function isAppSignInUrl(url: string): boolean {
  const parsed = URL.parse(url);
  return parsed !== null && parsed.protocol === "https:" && APP_SIGN_IN_HOSTS.has(parsed.hostname);
}

/** Opens a sign-in page on this device, wherever Yunoo runs. False when it could not. */
export async function openSignIn(url: string): Promise<boolean> {
  if (!isAppSignInUrl(url)) return false;
  try {
    await ensureLocalApi().shell.openExternal(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * A tab taken in the click itself, for an address known later: a browser blocks a tab opened after
 * a wait. The desktop app opens the person's browser, and needs none.
 */
export function reserveSignIn(): {
  readonly open: (url: string) => Promise<boolean>;
  readonly close: () => void;
} {
  if (window.desktopBridge) return { open: openSignIn, close: () => {} };
  const tab = window.open("", "_blank");
  if (tab !== null) tab.opener = null;
  return {
    open: async (url) => {
      if (tab === null || tab.closed) return false;
      if (!isAppSignInUrl(url)) {
        tab.close();
        return false;
      }
      // Through a link, so the page is not told where the person comes from.
      const link = tab.document.createElement("a");
      link.href = url;
      link.rel = "noreferrer";
      tab.document.body.append(link);
      link.click();
      return true;
    },
    close: () => tab?.close(),
  };
}
