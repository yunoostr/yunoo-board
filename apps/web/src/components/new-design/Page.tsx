import type * as React from "react";

import { FrameTopRow } from "./appFrameSlots";
import { Panel } from "./Panel";

/**
 * A page: its title, tabs and tools on the canvas, and its content in a panel that scrolls.
 * In the frame it goes in a `SidebarInset` with `panels`, and its header fills the top row.
 */
export function Page({
  title,
  tabs,
  tools,
  children,
}: {
  title: string;
  tabs?: React.ReactNode;
  tools?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-nd-canvas text-nd-body text-nd-text"
      data-slot="nd-page"
    >
      <FrameTopRow>
        <header className="flex h-(--nd-top-row-height) shrink-0 items-center gap-1">
          <h1 className="me-3 shrink-0 ps-1 font-semibold">{title}</h1>
          {tabs}
          {tools ? <div className="ms-auto flex shrink-0 items-center gap-1">{tools}</div> : null}
        </header>
      </FrameTopRow>
      <Panel className="flex-1">
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </Panel>
    </div>
  );
}

/** The centered column of a page meant for reading. A list goes edge to edge without it. */
export function PageColumn({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-(--nd-page-width) p-8">{children}</div>;
}
