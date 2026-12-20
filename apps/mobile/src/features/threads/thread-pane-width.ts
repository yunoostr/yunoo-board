import { createContext, use } from "react";

/** The width the thread screen has: its column, split pane or window. Null until measured. */
export const ThreadPaneWidthContext = createContext<number | null>(null);

export const useThreadPaneWidth = () => use(ThreadPaneWidthContext);
