import { useId } from "react";

/** Ties a `TabRow` to what its chosen tab shows, for screen readers: the row holds no panel. */
export function useTabPanel(value: string) {
  const id = useId();
  return {
    tab: (tab: string) => ({
      id: `${id}-${tab}`,
      ...(tab === value ? { "aria-controls": `${id}-panel` } : {}),
    }),
    panel: { id: `${id}-panel`, role: "tabpanel", "aria-labelledby": `${id}-${value}` },
  } as const;
}
