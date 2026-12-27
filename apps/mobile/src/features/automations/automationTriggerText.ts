import {
  type AutomationProjectServices,
  type AutomationTrigger,
  type EnvironmentId,
  scheduledTaskScheduleOf,
} from "@yunoo/contracts";
import { findProjectByPath } from "@yunoo/client-runtime/state/projects";
import { isWindowsDrivePath } from "@yunoo/shared/path";
import { useGT, useMessages } from "gt-react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useProjects } from "../../state/entities";
import { formatScheduledTaskInterval } from "../settings/scheduledTaskPresentation";
import { serviceName } from "./AutomationIcon";
import { useConjunction, useTimeOf } from "./automationText";

export interface TriggerText {
  readonly name: string;
  readonly line: string;
  /** The kind of the service it watches, when known. */
  readonly service?: string | undefined;
}

/** What starts an automation, in two lines: when or on what, then where. */
export function useTriggerText(
  environmentId: EnvironmentId,
  services: AutomationProjectServices | undefined,
) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const timeOf = useTimeOf();
  const list = useConjunction();
  const projects = useProjects().filter((each) => each.environmentId === environmentId);
  const projectAt = (project: string) =>
    project.startsWith("/") || isWindowsDrivePath(project)
      ? findProjectByPath(projects, project)
      : projects.find((each) => each.id === project);
  const where = (project = "", kind: "issues" | "pullRequests") => {
    const found = projectAt(project);
    const service = (services?.[found?.id ?? project] ?? services?.[project])?.[kind] ?? undefined;
    const name = found?.title ?? project;
    return {
      service,
      line: [service === undefined ? "" : serviceName(service), name]
        .filter((part) => part !== "")
        .join(", "),
    };
  };
  const clock = (time: string) => {
    const [hours = "0", minutes = "0"] = time.split(":");
    return timeOf(new Date(2000, 0, 3, Number(hours), Number(minutes)));
  };
  const weekday = (day: number) =>
    new Intl.DateTimeFormat(locale, { weekday: "long" }).format(new Date(2000, 0, 2 + day));
  const atTime = (time: string, days: ReadonlyArray<number>) =>
    days.length === 0 || days.length === 7
      ? gt`Every day at ${{ time: clock(time) }}`
      : gt`Every ${{ days: list(days.map(weekday)) }} at ${{ time: clock(time) }}`;
  const newer = (): TriggerText => ({
    name: gt`A trigger of a newer version`,
    line: gt`Update this app to read it`,
  });
  /** When a scheduled task runs. Its hour is its machine's, which may not be this phone's. */
  const scheduled = (
    trigger: Extract<AutomationTrigger, { readonly type: "scheduledTask" }>,
  ): TriggerText => {
    const schedule = scheduledTaskScheduleOf(trigger);
    switch (schedule?.type) {
      case "fixed_time":
        return {
          name: atTime(schedule.timeOfDay, [...new Set(schedule.weekdays ?? [])]),
          line: gt`By the clock of its machine`,
        };
      case "once": {
        const at = new Date(schedule.runAt);
        const day = new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(at);
        return {
          name: gt`Once, ${{ time: `${day}, ${timeOf(at)}` }}`,
          line: gt`One time only`,
        };
      }
      case "interval":
        return {
          name: formatScheduledTaskInterval(schedule.everyMs, m),
          line: gt`Over and over`,
        };
      case "webhook":
        return { name: gt`When a service calls it`, line: gt`An address to call` };
      default:
        return newer();
    }
  };
  return (trigger: AutomationTrigger | null): TriggerText => {
    switch (trigger?.type) {
      case undefined:
        return { name: gt`Start`, line: gt`Not chosen yet` };
      case "manual":
        return { name: gt`When I start it`, line: gt`By hand` };
      case "time": {
        const zone = (trigger.timeZone ?? "").split("/").at(-1)?.replaceAll("_", " ") ?? "";
        return {
          name: atTime(trigger.time ?? "09:00", trigger.weekdays ?? []),
          line: zone === "" ? gt`By the clock of its machine` : gt`${{ zone }} time`,
        };
      }
      case "interval":
        return {
          name: formatScheduledTaskInterval((trigger.everyMinutes ?? 60) * 60_000, m),
          line: gt`Over and over`,
        };
      case "issueOpened":
        return { name: gt`A new issue`, ...where(trigger.project, "issues") };
      case "issueChanged": {
        const to = trigger.to ?? "…";
        return {
          name:
            trigger.change === "label"
              ? gt`An issue gets the label ${{ to }}`
              : trigger.change === "assignee"
                ? gt`An issue is assigned to ${{ to }}`
                : trigger.change === undefined || trigger.change === "state"
                  ? gt`An issue moves to ${{ to }}`
                  : gt`An issue changes`,
          ...where(trigger.project, "issues"),
        };
      }
      case "pullRequestOpened":
        return { name: gt`A new pull request`, ...where(trigger.project, "pullRequests") };
      case "webhook":
        return { name: gt`When a service calls it`, line: gt`An address to call` };
      case "scheduledTask":
        return scheduled(trigger);
      default:
        return newer();
    }
  };
}
