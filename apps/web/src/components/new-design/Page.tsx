import type * as React from "react";

/** The centered column of a page meant for reading. A list goes edge to edge without it. */
export function PageColumn({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-(--nd-page-width) p-8">{children}</div>;
}
