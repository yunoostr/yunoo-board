import type { SidebarMode } from "@yunoo/contracts/settings";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Bouille } from "../../bots/Bouille";
import { ProjectMonogram } from "../../ProjectMonogram";
import { ThreadDot } from "../../ThreadDot";
import { useScopedSettings, useUpdateScopedSettings } from "../../settings/useScopedSettings";

function Stroke({ className }: { readonly className: string }) {
  return <span className={cn("h-1 rounded-full bg-nd-line-selected", className)} />;
}

const PREVIEW_ROW = "flex items-center gap-2 rounded-lg border border-transparent px-1.75";
const PREVIEW_ROW_ON = "border-nd-line-selected bg-nd-selected";

/** Three bots, the second one open. */
function BotsPreview() {
  const rows = [
    { color: "#e5534b", accessory: "beret", line: "w-19.5" },
    { color: "#c9b5f8", accessory: "glasses", line: "w-17" },
    { color: "#8b5cf6", accessory: "none", line: "w-14.5" },
  ] as const;
  return rows.map((row, index) => (
    <span
      key={row.color}
      className={cn(PREVIEW_ROW, "h-9.5 [&_svg]:block", index === 1 && PREVIEW_ROW_ON)}
    >
      <Bouille still color={row.color} accessory={row.accessory} state="idle" size={22} />
      <span className="flex flex-col gap-1.25">
        <Stroke className="w-10.5" />
        <Stroke className={row.line} />
      </span>
    </span>
  ));
}

/** Two projects, with the threads of the first. */
function ThreadsPreview() {
  return (
    <>
      <span className={cn(PREVIEW_ROW, "h-7")}>
        <ProjectMonogram text="PW" color="blue" className="size-4.5" />
        <Stroke className="w-14" />
      </span>
      <span className={cn(PREVIEW_ROW, PREVIEW_ROW_ON, "ms-3.5 h-7")}>
        <ThreadDot state={{ dot: "working", detail: null, connection: null }} label="" />
        <Stroke className="w-24" />
      </span>
      <span className={cn(PREVIEW_ROW, "ms-3.5 h-7")}>
        <ThreadDot state={{ dot: "done", detail: null, connection: null }} label="" />
        <Stroke className="w-18.5" />
      </span>
      <span className={cn(PREVIEW_ROW, "h-7")}>
        <ProjectMonogram text="IN" color="violet" className="size-4.5" />
        <Stroke className="w-12" />
      </span>
    </>
  );
}

function BarCard({
  value,
  chosen,
  title,
  description,
  children,
}: {
  readonly value: SidebarMode;
  readonly chosen: boolean;
  readonly title: string;
  readonly description: string;
  readonly children: ReactNode;
}) {
  return (
    <Radio.Root
      value={value}
      aria-label={title}
      className="flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-nd-panel border border-nd-line text-start outline-none hover:border-nd-line-selected focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-checked:border-nd-text-muted"
    >
      <span
        aria-hidden
        className="mx-3 mt-3 grid h-37 content-start gap-1 self-stretch overflow-hidden rounded-t-nd-item border border-b-0 border-nd-line bg-nd-canvas p-2"
      >
        {children}
      </span>
      <span className="flex items-center gap-2 self-stretch border-t border-nd-line px-3.5 py-2.5">
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-nd-text">{title}</span>
          <span className="block text-xs text-nd-text-muted">{description}</span>
        </span>
        {chosen ? <CheckIcon aria-hidden className="size-4 shrink-0 text-nd-text-muted" /> : null}
      </span>
    </Radio.Root>
  );
}

/** What the bar shows, picked from a small drawing of each. The same setting as in General. */
export function BarChoice() {
  const gt = useGT();
  const { sidebarMode } = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <RadioGroup
      aria-label={gt`What the sidebar shows`}
      className="grid grid-cols-2 gap-2 max-sm:grid-cols-1"
      value={sidebarMode}
      onValueChange={(chosen: SidebarMode) =>
        updateSettings({ sidebarMode: chosen, sidebarModeNoticePending: false })
      }
    >
      <BarCard
        value="bots"
        chosen={sidebarMode === "bots"}
        title={gt`Bots`}
        description={gt`One row per bot, its threads as tabs`}
      >
        <BotsPreview />
      </BarCard>
      <BarCard
        value="threads"
        chosen={sidebarMode === "threads"}
        title={gt({ context: "the sidebar mode that lists threads" })`Threads`}
        description={gt`Your threads, grouped by project`}
      >
        <ThreadsPreview />
      </BarCard>
    </RadioGroup>
  );
}
