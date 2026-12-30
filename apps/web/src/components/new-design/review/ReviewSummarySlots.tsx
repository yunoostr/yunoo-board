import { createContext, use, type ReactNode } from "react";

/**
 * What the panel puts on the Summary: it changes with every read, while the Summary, which draws
 * every remark, does not.
 */
export const ReviewSummarySlots = createContext<{
  /** The title, who opened it, its branches, and what stops the merge. */
  readonly head: ReactNode;
  /** The threads that worked on it. */
  readonly threads: ReactNode;
} | null>(null);

export function ReviewSummarySlot({ name }: { readonly name: "head" | "threads" }) {
  return use(ReviewSummarySlots)?.[name] ?? null;
}
