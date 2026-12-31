import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { useId } from "react";

import { persistClientSettingsPatch, useClientSettings } from "../../hooks/useSettings";
import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { Button } from "../ui/button";

const dismiss = () => void persistClientSettingsPatch({ newDesignNoticePending: false });

/** Said once to someone coming from the previous design: where things went. */
export function NewDesignNotice() {
  const gt = useGT();
  const headingId = useId();
  const pending = useClientSettings((settings) => settings.newDesignNoticePending === true);
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "commandPalette.toggle",
  );
  if (!pending) return null;
  return (
    <section
      aria-labelledby={headingId}
      data-testid="new-design-notice"
      className="m-2 mb-0 shrink-0 rounded-nd-item border border-nd-line bg-nd-raised p-3 text-nd-text-muted text-xs"
    >
      <h2 id={headingId} className="font-semibold text-nd-body text-nd-text">
        {gt`Yunoo has a new design`}
      </h2>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        <li>
          {gt`A bot's threads are tabs above the conversation. When there are more, an arrow beside them lists the rest.`}
        </li>
        <li>{gt`Right-click a tab for everything you can do with its thread.`}</li>
        <li>
          {shortcut
            ? gt`To search, press ${{ shortcut }}.`
            : gt`To search, open the command palette.`}
        </li>
      </ul>
      <Button size="xs" variant="outline" className="mt-2.5" onClick={dismiss}>
        {gt`Got it`}
      </Button>
    </section>
  );
}
