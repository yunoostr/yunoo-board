import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ThreadDotState } from "@yunoo/client-runtime/state/thread-dot";
import { BotId, type BotYunooPicture, type ProjectIconColor } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { ProjectMonogram } from "../ProjectMonogram";
import { SettingsSection } from "../settings/settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "../settings/useScopedSettings";
import { ThreadDot } from "../ThreadDot";
import { FlatFace } from "./FlatFace";

/** A line of text, drawn. */
function Stroke({ width }: { readonly width: number }) {
  return <span className="block h-1 rounded-full bg-nd-line-selected" style={{ width }} />;
}

const PREVIEW_ROW = "flex items-center gap-2 rounded-lg border border-transparent px-1.75";
const PREVIEW_OPEN = "border-nd-line-selected bg-nd-selected";

const FACES: ReadonlyArray<BotYunooPicture> = [
  { kind: "yunoo", color: "#e05a9c", accessory: "beret" },
  { kind: "yunoo", color: "#f08a3c", accessory: "headphones" },
  { kind: "yunoo", color: "#3fb8a1", accessory: "glasses" },
];

function BotsPreview() {
  return FACES.map((picture, index) => (
    <span key={picture.accessory} className={cn(PREVIEW_ROW, "h-9.5", index === 1 && PREVIEW_OPEN)}>
      <FlatFace
        environmentId={null}
        bot={{ id: BotId.make("preview"), picture, updatedAt: "" }}
        mood="idle"
        decisions={0}
        size={22}
      />
      <span className="flex flex-col gap-1.25">
        <Stroke width={42} />
        <Stroke width={78 - index * 10} />
      </span>
    </span>
  ));
}

function PreviewProject(props: {
  readonly text: string;
  readonly color: ProjectIconColor;
  readonly width: number;
}) {
  return (
    <span className={cn(PREVIEW_ROW, "h-7")}>
      <ProjectMonogram text={props.text} color={props.color} className="size-4.5" />
      <Stroke width={props.width} />
    </span>
  );
}

const WORKING: ThreadDotState = { dot: "working", detail: null, connection: null };
const DONE: ThreadDotState = { dot: "done", detail: null, connection: null };

function ThreadsPreview() {
  return (
    <>
      <PreviewProject text="PW" color="blue" width={56} />
      <span className={cn(PREVIEW_ROW, PREVIEW_OPEN, "ms-3.5 h-7")}>
        <ThreadDot state={WORKING} label="" />
        <Stroke width={96} />
      </span>
      <span className={cn(PREVIEW_ROW, "ms-3.5 h-7")}>
        <ThreadDot state={DONE} label="" />
        <Stroke width={74} />
      </span>
      <PreviewProject text="IN" color="pink" width={48} />
    </>
  );
}

function BarCard(props: {
  readonly value: "bots" | "threads";
  readonly name: string;
  readonly description: string;
  readonly children: ReactNode;
}) {
  const id = `bar-choice-${props.value}`;
  return (
    <Radio.Root
      value={props.value}
      aria-labelledby={id}
      aria-describedby={`${id}-description`}
      className="group/bar flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-nd-panel border border-nd-line text-start outline-none hover:border-nd-line-selected focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-checked:border-nd-text-muted"
    >
      <span
        aria-hidden
        className="mx-3 mt-3 flex h-37 flex-col gap-1 overflow-hidden rounded-t-nd-item border border-b-0 border-nd-line bg-nd-canvas p-2"
      >
        {props.children}
      </span>
      <span className="flex items-center gap-2 border-t border-nd-line px-3.5 py-2.5 text-xs text-nd-text-muted">
        <span className="min-w-0 flex-1">
          <span id={id} className="block text-nd-body font-medium text-nd-text">
            {props.name}
          </span>
          <span id={`${id}-description`} className="block">
            {props.description}
          </span>
        </span>
        <CheckIcon
          aria-hidden
          className="size-4 shrink-0 text-nd-text opacity-0 group-data-checked/bar:opacity-100"
        />
      </span>
    </Radio.Root>
  );
}

/** Settings, Appearance: what the bar next to the rail lists. It changes at once. */
export function BarChoice() {
  const gt = useGT();
  const mode = useScopedSettings((settings) => settings.sidebarMode);
  const updateSettings = useUpdateScopedSettings();
  const title = gt({ context: "settings section: the list of bots or threads" })`The bar`;
  return (
    <SettingsSection id="bar" title={title} variant="plain">
      <RadioGroup
        aria-label={title}
        value={mode}
        onValueChange={(next) => {
          if (next === "bots" || next === "threads") {
            updateSettings({ sidebarMode: next, sidebarModeNoticePending: false });
          }
        }}
        className="grid grid-cols-2 gap-2"
      >
        <BarCard
          value="bots"
          name={gt`Bots`}
          description={gt`One row per bot, its threads in tabs`}
        >
          <BotsPreview />
        </BarCard>
        <BarCard
          value="threads"
          name={gt({ context: "the sidebar mode that lists threads" })`Threads`}
          description={gt`Your threads, sorted by project`}
        >
          <ThreadsPreview />
        </BarCard>
      </RadioGroup>
    </SettingsSection>
  );
}
