import type { ScopedThreadRef } from "@yunoo/contracts";
import type { ReactNode } from "react";

import { useLinkContextMenu } from "~/browser/LinkMenuArea";
import { useOpenLink } from "~/browser/useOpenLink";
import { isWebUrl } from "~/browser/webUrl";
import { isElectron } from "~/env";

import { FileLinksContext, openLinkWindow } from "./fileLinksContext";

/** Opens a document's links as the thread's other links. In a web browser they open a window. */
export function FileLinksProvider(props: {
  readonly threadRef: ScopedThreadRef | undefined;
  readonly children: ReactNode;
}) {
  const openLink = useOpenLink(props.threadRef);
  const showLinkMenu = useLinkContextMenu(props.threadRef);
  return (
    <FileLinksContext
      value={{
        open: (url) => {
          if (isElectron && isWebUrl(url)) void openLink(url).catch(console.error);
          else openLinkWindow(url);
        },
        showMenu: (event, url) => {
          if (isWebUrl(url)) showLinkMenu(event, url);
        },
      }}
    >
      {props.children}
    </FileLinksContext>
  );
}
