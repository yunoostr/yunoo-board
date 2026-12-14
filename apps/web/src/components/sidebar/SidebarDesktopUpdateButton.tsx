import { T } from "gt-react";
import { RefreshCwIcon } from "lucide-react";

import { requestDesktopUpdateRestart, useDesktopUpdateReminder } from "../../desktopUpdate";

export function SidebarDesktopUpdateButton() {
  const update = useDesktopUpdateReminder();
  if (update === null) return null;
  return (
    <button
      type="button"
      className="mx-(--sidebar-row-content-inset) flex min-h-7 shrink-0 cursor-pointer items-center gap-2 rounded-lg bg-sidebar-control-surface px-2 py-1.5 text-left text-2xs leading-4 font-medium text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => void requestDesktopUpdateRestart()}
    >
      <RefreshCwIcon className="size-3.5 shrink-0" />
      <T>Restart to update</T>
    </button>
  );
}
