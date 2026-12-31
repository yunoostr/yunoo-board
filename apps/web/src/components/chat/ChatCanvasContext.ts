import { createContext, useContext } from "react";
import type { resolveChatCanvasLayout } from "./chatCanvasLayout";

export const ChatCanvasContext = createContext<{
  container: { width: number; height: number };
  layout: ReturnType<typeof resolveChatCanvasLayout>;
  previewKey: string | null;
} | null>(null);

export const useChatCanvas = () => useContext(ChatCanvasContext);

export const ChatCanvasTimelineContext = createContext<{
  previewEndInset: number | null;
  registerTimeline: (element: HTMLElement | null) => void;
} | null>(null);
