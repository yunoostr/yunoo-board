import {
  AutomationId,
  type Automation,
  type AutomationListResult,
  type AutomationSummary,
  type AutomationsHeld,
  type AutomationsPaused,
  type AutomationsResumed,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";

import type { DemoContent } from "./content.ts";
import { bump, type DemoState, iso } from "./scenario.ts";

type AutomationContent = DemoContent["automations"][number];

const DAY_LIMIT = 8;

/** The next time it starts, in the time zone of the device the demo runs on. */
function nextRunAt({ trigger }: AutomationContent, now: number): string | null {
  const [hour = 0, minute = 0] = trigger.time.split(":").map(Number);
  const today = DateTime.makeUnsafe(now).pipe(
    DateTime.setZone(DateTime.zoneMakeLocal()),
    DateTime.setParts({ hour, minute, second: 0, millisecond: 0 }),
  );
  for (let days = 0; days < DAY_LIMIT; days += 1) {
    const day = DateTime.add(today, { days });
    const { weekDay } = DateTime.toParts(day);
    if (day.epochMilliseconds > now && trigger.weekdays.includes(weekDay)) {
      return iso(day.epochMilliseconds);
    }
  }
  return null;
}

function summary(state: DemoState, content: AutomationContent, now: number): AutomationSummary {
  const paused = state.pausedAutomations[content.id];
  const createdAt = iso(state.startedAt - 7 * 24 * 60 * 60_000);
  const bots = [
    ...new Set(content.steps.flatMap((step) => (step.type === "bot" ? (step.bot ?? []) : []))),
  ];
  return {
    id: AutomationId.make(content.id),
    name: content.name,
    enabled: paused === undefined,
    publishedVersion: 1,
    createdAt,
    updatedAt: iso(state.switchedAutomations[content.id] ?? state.startedAt),
    trigger: content.trigger.type,
    steps: [...new Set(content.steps.map((step) => step.type))],
    bots,
    stepBots: bots.map((bot) => ({ bot })),
    nextRunAt: paused === undefined ? nextRunAt(content, now) : null,
    ...(paused === undefined
      ? {}
      : { pausedAt: iso(paused.at), pausedByPerson: true, pausedTogether: paused.together }),
  };
}

export function demoAutomationList(state: DemoState, now: number): AutomationListResult {
  return { automations: state.content.automations.map((each) => summary(state, each, now)) };
}

export function demoAutomation(state: DemoState, id: string, now: number): Automation | undefined {
  const content = state.content.automations.find((each) => each.id === id);
  if (content === undefined) return undefined;
  const { steps, links } = content;
  const timeZone = DateTime.zoneToString(DateTime.zoneMakeLocal());
  const graph = { trigger: { ...content.trigger, timeZone }, steps, links };
  return {
    ...summary(state, content, now),
    draft: { graph, revision: 1, updatedAt: iso(state.startedAt), problems: [] },
    published: graph,
  };
}

const active = (state: DemoState) =>
  state.content.automations.filter((each) => state.pausedAutomations[each.id] === undefined);

/** What pausing every automation would do: none of them has a run under way in the demo. */
export function demoAutomationsHeld(state: DemoState): AutomationsHeld {
  const on = active(state).map(({ id, name }) => ({ id: AutomationId.make(id), name }));
  return {
    active: on,
    unfinishedRuns: 0,
    pausedRuns: 0,
    waitingStarts: 0,
    pausing: { active: on.length, underWay: 0, waiting: 0 },
  };
}

function switchAutomations(
  state: DemoState,
  ids: ReadonlyArray<string>,
  enabled: boolean,
  now: number,
  together: boolean,
): DemoState {
  const pausedAutomations = { ...state.pausedAutomations };
  const switchedAutomations = { ...state.switchedAutomations };
  for (const id of ids) {
    if (enabled) delete pausedAutomations[id];
    else pausedAutomations[id] = { at: now, together };
    switchedAutomations[id] = now;
  }
  return bump(state, { pausedAutomations, switchedAutomations });
}

export const setDemoAutomationEnabled = (
  state: DemoState,
  input: { readonly id: string; readonly enabled: boolean },
  now: number,
) => switchAutomations(state, [input.id], input.enabled, now, false);

export function pauseDemoAutomations(
  state: DemoState,
  now: number,
): { readonly state: DemoState; readonly result: AutomationsPaused } {
  const ids = active(state).map(({ id }) => id);
  return {
    state: switchAutomations(state, ids, false, now, true),
    result: { paused: ids.length },
  };
}

export function resumeDemoAutomations(
  state: DemoState,
  now: number,
): { readonly state: DemoState; readonly result: AutomationsResumed } {
  const ids = Object.entries(state.pausedAutomations).flatMap(([id, paused]) =>
    paused?.together === true ? [id] : [],
  );
  return {
    state: switchAutomations(state, ids, true, now, true),
    result: { resumed: ids.length, refused: [] },
  };
}
