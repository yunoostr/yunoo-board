import type { SidebarMode } from "@yunoo/contracts/settings";
import { useGT } from "gt-react";
import { useId } from "react";

import { persistClientSettingsPatch, useClientSettings } from "~/hooks/useSettings";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

/** Switches the sidebar between its bots and its threads; the same setting as in Settings. */
export function SidebarModeSwitch() {
  const gt = useGT();
  const mode = useClientSettings((settings) => settings.sidebarMode);
  const choose = (next: SidebarMode) =>
    // Choosing a mode answers the notice that announced the bots mode.
    void persistClientSettingsPatch({ sidebarMode: next, sidebarModeNoticePending: false });
  return (
    <ToggleGroup
      aria-label={gt`What the sidebar shows`}
      data-testid="sidebar-mode-switch"
      className="mt-2 grid w-full grid-cols-2"
      value={[mode]}
      onValueChange={(next) => {
        const [chosen] = next;
        if (chosen === "bots" || chosen === "threads") choose(chosen);
      }}
    >
      <Toggle value="bots">{gt`Bots`}</Toggle>
      <Toggle value="threads">{gt({
        context: "the sidebar mode that lists threads",
      })`Threads`}</Toggle>
    </ToggleGroup>
  );
}

/** Said once after the update that moved the sidebar to the bots mode. */
export function SidebarModeNotice() {
  const gt = useGT();
  const pending = useClientSettings((settings) => settings.sidebarModeNoticePending);
  const headingId = useId();
  if (!pending) return null;
  return (
    <section
      aria-labelledby={headingId}
      data-testid="sidebar-mode-notice"
      className="mt-2 rounded-lg bg-sidebar-control-surface px-2.5 pt-2 pb-2 text-xs"
    >
      <h2 id={headingId} className="text-sm font-medium text-sidebar-foreground">
        {gt`The sidebar now shows your bots`}
      </h2>
      <p className="mt-1 text-sidebar-muted-foreground">
        {gt`The threads they start are under each of them. Your threads without a bot are at the bottom.`}
      </p>
      <div className="mt-2 flex gap-1.5">
        <Button
          size="xs"
          variant="secondary"
          onClick={() => void persistClientSettingsPatch({ sidebarModeNoticePending: false })}
        >
          {gt`Got it`}
        </Button>
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() =>
            void persistClientSettingsPatch({
              sidebarMode: "threads",
              sidebarModeNoticePending: false,
            })
          }
        >
          {gt`Back to threads`}
        </Button>
      </div>
    </section>
  );
}
