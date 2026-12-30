import { createContext, use } from "react";

import type { NewDesignColors } from "../colors";

export const ChatDesignContext = createContext<NewDesignColors | null>(null);

/** The new design's colors in a conversation drawn in it; null in the current design. */
export const useChatDesign = (): NewDesignColors | null => use(ChatDesignContext);

export type CloseChatSheet = (then?: () => void) => void;
export const ChatSheetContext = createContext<CloseChatSheet>((then) => then?.());

/**
 * Closes the sheet around it. `then` runs once the sheet is gone: iOS opens no picker, share panel
 * or page while one is still on its way out. Outside a sheet, it runs at once.
 */
export const useCloseChatSheet = (): CloseChatSheet => use(ChatSheetContext);
