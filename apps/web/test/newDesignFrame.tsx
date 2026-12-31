import { type ReactNode, useState } from "react";

import { AppFrameContext, type ListTitle } from "~/components/new-design/appFrameSlots";
import { SidebarProvider } from "~/components/ui/sidebar";

/** The places of the new design's frame, for a test of what fills them. */
export function NewDesignFrame({ children }: { readonly children: ReactNode }) {
  const [topRow, setTopRow] = useState<HTMLElement | null>(null);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const [page, setPage] = useState<HTMLElement | null>(null);
  const [list, setList] = useState<HTMLElement | null>(null);
  const [title, setListTitle] = useState<ListTitle | null>(null);
  return (
    <AppFrameContext value={{ topRow, tools, coverRow: null, page, list, setListTitle }}>
      <SidebarProvider className="flex-col">
        <header className="flex h-10 shrink-0">
          <h1>{title?.title}</h1>
          <div ref={setTopRow} className="flex-1" />
          <div ref={setTools} />
        </header>
        <div className="flex min-h-0 flex-1">
          <nav ref={setList} className="w-68 shrink-0" aria-label="The page's list" />
          {children}
        </div>
        <div ref={setPage} />
      </SidebarProvider>
    </AppFrameContext>
  );
}
