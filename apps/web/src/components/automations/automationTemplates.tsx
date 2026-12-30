import { useNavigate } from "@tanstack/react-router";
import {
  AUTOMATION_TRIGGER_ID,
  type AutomationGraph,
  type AutomationProjectServices,
  type EnvironmentId,
} from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { ClockIcon, InboxIcon, SplitIcon, UserCheckIcon } from "lucide-react";
import type { ElementType } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { CatalogSection } from "../catalog/Catalog";
import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { AnyBot } from "./AutomationBotStep";
import { servicePresentation } from "./automationStepText";

type Need = "issues" | "pullRequests";
type Link = Need | "bot" | "clock" | "inbox" | "approval" | "condition";

/** The logos a template has room for. */
const CHAIN_LOGOS = 4;

/** What a template goes through, in order, as logos: its trigger, then each step. */
const chainOf = (graph: AutomationGraph): ReadonlyArray<readonly [string, Link]> => {
  const chain: ReadonlyArray<readonly [string, Link]> = [
    [
      AUTOMATION_TRIGGER_ID,
      graph.trigger?.type === "pullRequestOpened"
        ? "pullRequests"
        : graph.trigger?.type === "time" || graph.trigger?.type === "interval"
          ? "clock"
          : "issues",
    ],
    ...graph.steps.map((step): readonly [string, Link] => [
      step.id,
      step.type === "notify"
        ? "inbox"
        : step.type === "approval"
          ? "approval"
          : step.type === "condition"
            ? "condition"
            : step.type === "bot"
              ? "bot"
              : step.type === "pullRequest"
                ? "pullRequests"
                : "issues",
    ]),
  ];
  if (chain.length <= CHAIN_LOGOS) return chain;
  // Longer than its place: the apps and the bot say what it is about, the paths do not.
  return chain
    .filter(([, link]) => link !== "condition")
    .filter(([, link], index, kept) => link !== kept[index - 1]?.[1])
    .slice(0, CHAIN_LOGOS);
};

/** The project a step is on. Still to choose, it has none: a blank one would be saved as a project. */
type ChosenProject = { readonly project?: string };

/** A template: an automation that works once what it flags is filled, and nothing more. */
interface AutomationTemplate {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  /** The kinds of service it reads or writes. */
  readonly needs: ReadonlyArray<Need>;
  /** Its graph on these projects; one left out is flagged in the editor. */
  readonly graph: (projects: Readonly<Record<Need, ChosenProject>>) => AutomationGraph;
}

const trigger = (path: string) => ({ ref: { step: AUTOMATION_TRIGGER_ID, path: [path] } });
const fromTrigger = [trigger("url")];
const answer = (step: string, key: string) => ({ ref: { step, path: ["answers", key] } });

/** Our own templates, each opening as a draft that is off and writes nothing before Turn on. */
function useTemplates(): ReadonlyArray<AutomationTemplate> {
  const gt = useGT();
  return [
    {
      key: "triage",
      name: gt`Sort new issues`,
      description: gt`A bot reads each new issue: it asks what is missing, or the issue moves to the state you choose.`,
      needs: ["issues"],
      graph: ({ issues }) => ({
        trigger: { type: "issueOpened", ...issues },
        steps: [
          {
            id: "study",
            title: gt`Study the issue`,
            type: "bot",
            brief: [
              { text: gt`Read this issue: ` },
              trigger("title"),
              { text: " " },
              trigger("url"),
              {
                text: `\n${gt`Look at the code it is about. If something is missing to handle it, write the questions to ask. Otherwise, give it a priority from 1, the most urgent, to 4.`}`,
              },
            ],
            answers: [
              { key: "missing", label: gt`Something is missing`, kind: "yesNo" },
              { key: "questions", label: gt`Questions to ask`, kind: "text", mayBeEmpty: true },
              {
                key: "priority",
                label: gt`Priority`,
                kind: "choice",
                choices: ["1", "2", "3", "4"],
                mayBeEmpty: true,
              },
            ],
          },
          {
            id: "unclear",
            title: gt`Is something missing?`,
            type: "condition",
            rules: [
              { left: [answer("study", "missing")], operator: "equals", right: [{ text: "true" }] },
            ],
          },
          {
            id: "ask",
            title: gt`Ask the questions`,
            type: "issue",
            action: "comment",
            ...issues,
            issue: fromTrigger,
            body: [answer("study", "questions")],
          },
          {
            id: "move",
            title: gt`Move the issue`,
            type: "issue",
            action: "setState",
            ...issues,
            issue: fromTrigger,
          },
          {
            id: "tell",
            title: "",
            type: "notify",
            message: [
              { text: gt`Issue sorted: ` },
              trigger("title"),
              { text: `\n${gt`Priority: `}` },
              answer("study", "priority"),
            ],
          },
        ],
        links: [
          { from: AUTOMATION_TRIGGER_ID, to: "study" },
          { from: "study", to: "unclear" },
          { from: "unclear", to: "ask", branch: "yes" },
          { from: "unclear", to: "move", branch: "no" },
          { from: "move", to: "tell" },
        ],
      }),
    },
    {
      key: "review",
      name: gt`Review each pull request`,
      description: gt`A bot reads each new pull request, then its review is posted as a comment.`,
      needs: ["pullRequests"],
      graph: ({ pullRequests }) => ({
        trigger: { type: "pullRequestOpened", ...pullRequests },
        steps: [
          {
            id: "read",
            title: gt`Review the pull request`,
            type: "bot",
            brief: [
              { text: gt`Review this pull request: ` },
              trigger("title"),
              { text: " " },
              trigger("url"),
              {
                text: `\n${gt`Look for what is wrong or risky, and say where. Change nothing and post nothing: your answer is posted for you.`}`,
              },
            ],
            answers: [{ key: "review", label: gt`Your review`, kind: "text" }],
          },
          {
            id: "post",
            title: gt`Post the review`,
            type: "pullRequest",
            action: "comment",
            ...pullRequests,
            pullRequest: fromTrigger,
            body: [answer("read", "review")],
          },
        ],
        links: [
          { from: AUTOMATION_TRIGGER_ID, to: "read" },
          { from: "read", to: "post" },
        ],
      }),
    },
    {
      key: "new-issue",
      name: gt`Notify me of each new issue`,
      description: gt`Each new issue sends a message to your inbox, with its title and link.`,
      needs: ["issues"],
      graph: ({ issues }) => ({
        trigger: { type: "issueOpened", ...issues },
        steps: [
          {
            id: "tell",
            title: "",
            type: "notify",
            message: [{ text: gt`New issue: ` }, trigger("title"), { text: "\n" }, trigger("url")],
          },
        ],
        links: [{ from: AUTOMATION_TRIGGER_ID, to: "tell" }],
      }),
    },
    {
      key: "pull-request-checklist",
      name: gt`Post a checklist on each pull request`,
      description: gt`Each new pull request gets a comment with three boxes to tick, which you can change.`,
      needs: ["pullRequests"],
      graph: ({ pullRequests }) => ({
        trigger: { type: "pullRequestOpened", ...pullRequests },
        steps: [
          {
            id: "checklist",
            title: "",
            type: "pullRequest",
            action: "comment",
            ...pullRequests,
            pullRequest: fromTrigger,
            body: [
              {
                text: gt`Before merging:
- [ ] The tests pass
- [ ] The change is shown with a screenshot
- [ ] The release notes say what changes`,
              },
            ],
          },
        ],
        links: [{ from: AUTOMATION_TRIGGER_ID, to: "checklist" }],
      }),
    },
    {
      key: "urgent-issues",
      name: gt`Sort urgent issues`,
      description: gt`A new issue labelled urgent moves to the state you choose, and you are told.`,
      needs: ["issues"],
      graph: ({ issues }) => ({
        trigger: { type: "issueOpened", ...issues },
        steps: [
          {
            id: "urgent",
            title: "",
            type: "condition",
            rules: [
              {
                left: [{ ref: { step: AUTOMATION_TRIGGER_ID, path: ["labels", "name"] } }],
                operator: "contains",
                // The label as trackers name it, not a translated word: a translation would match
                // no label in the tracker.
                right: [{ text: "urgent" }],
              },
            ],
          },
          {
            id: "move",
            title: "",
            type: "issue",
            action: "setState",
            ...issues,
            issue: fromTrigger,
          },
          {
            id: "tell",
            title: "",
            type: "notify",
            message: [
              { text: gt`Urgent issue: ` },
              trigger("title"),
              { text: "\n" },
              trigger("url"),
            ],
          },
        ],
        links: [
          { from: AUTOMATION_TRIGGER_ID, to: "urgent" },
          { from: "urgent", to: "move", branch: "yes" },
          { from: "move", to: "tell" },
        ],
      }),
    },
    {
      key: "approve-before-done",
      name: gt`Ask for my approval before finishing an issue`,
      description: gt`When an issue gets the label you choose, you approve in your inbox, then it moves to the state you choose.`,
      needs: ["issues"],
      graph: ({ issues }) => ({
        trigger: { type: "issueChanged", ...issues, change: "label" },
        steps: [
          {
            id: "ask",
            title: "",
            type: "approval",
            question: [
              { text: gt`Can this issue be finished? ` },
              trigger("title"),
              { text: "\n" },
              trigger("url"),
            ],
          },
          {
            id: "finish",
            title: "",
            type: "issue",
            action: "setState",
            ...issues,
            issue: fromTrigger,
          },
        ],
        links: [
          { from: AUTOMATION_TRIGGER_ID, to: "ask" },
          { from: "ask", to: "finish", branch: "yes" },
        ],
      }),
    },
    {
      key: "issue-per-pull-request",
      name: gt`File an issue for each pull request`,
      description: gt`Each new pull request files an issue that links to it.`,
      needs: ["pullRequests", "issues"],
      graph: ({ issues, pullRequests }) => ({
        trigger: { type: "pullRequestOpened", ...pullRequests },
        steps: [
          {
            id: "file",
            title: "",
            type: "issue",
            action: "create",
            ...issues,
            issueTitle: [{ text: gt`Review ` }, trigger("title")],
            body: [trigger("url")],
          },
        ],
        links: [{ from: AUTOMATION_TRIGGER_ID, to: "file" }],
      }),
    },
    {
      key: "monday-reminder",
      name: gt`Monday morning reminder`,
      description: gt`Every Monday at 9, a reminder in your inbox.`,
      needs: [],
      graph: () => ({
        trigger: {
          type: "time",
          time: "09:00",
          weekdays: [1],
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        steps: [
          {
            id: "tell",
            title: "",
            type: "notify",
            message: [{ text: gt`A new week: look at what waits for you.` }],
          },
        ],
        links: [{ from: AUTOMATION_TRIGGER_ID, to: "tell" }],
      }),
    },
  ];
}

/** For each kind of service: the one the projects use, whether it answers, and the project to fill in. */
function useServices(environmentId: EnvironmentId, services: AutomationProjectServices) {
  const connections = useEnvironmentQuery(
    issueTrackerEnvironment.connections({ environmentId, input: {} }),
  );
  const discovery = useEnvironmentQuery(
    sourceControlEnvironment.discovery({ environmentId, input: {} }),
    useMessages(),
  );
  const trackers = connections.data?.trackers;
  const hosts = discovery.data?.sourceControlProviders;
  // Until both said, a service with no answer yet is not said to be missing.
  const checked = [connections, discovery].every(
    (query) => query.data !== null || query.error !== null,
  );
  // A tracker of its own answers with its account; a git host, once signed in.
  const answers = (service: string) =>
    (trackers ?? []).some(
      (tracker) => tracker.tracker === service && tracker.connected && tracker.account !== null,
    ) ||
    (hosts ?? []).some((host) => host.kind === service && host.auth.status === "authenticated");
  return (need: Need) => {
    const using = Object.entries(services).flatMap(([project, each]) =>
      each[need] === null ? [] : [{ project, service: each[need] }],
    );
    const service = using[0]?.service;
    const answering = checked ? using.filter((each) => answers(each.service)) : using;
    return {
      service: (answering[0] ?? using[0])?.service ?? null,
      connected: answering.length > 0,
      toolMissing: (hosts ?? []).some((host) => host.kind === service && host.status === "missing"),
      // One project fits: it is filled in. Several: the editor flags the choice.
      chosen: (answering.length === 1
        ? { project: answering[0]!.project }
        : {}) satisfies ChosenProject,
    };
  };
}

const LINKS: Record<Exclude<Link, Need>, ElementType<{ className?: string }>> = {
  bot: AnyBot,
  clock: ClockIcon,
  inbox: InboxIcon,
  approval: UserCheckIcon,
  condition: SplitIcon,
};

/** "Templates to try": each opens as a linked draft, off, where only what it flags is left. */
export function AutomationTemplates(props: {
  readonly environmentId: EnvironmentId;
  readonly services: AutomationProjectServices;
  readonly onOpen: (name: string, graph: AutomationGraph) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const templates = useTemplates();
  const serviceFor = useServices(props.environmentId, props.services);
  const iconOf = (link: Link) => {
    if (link !== "issues" && link !== "pullRequests") return { Icon: LINKS[link], logo: false };
    const service = serviceFor(link).service;
    if (service !== null) return { Icon: servicePresentation(service).Icon, logo: true };
    return {
      Icon: link === "issues" ? IssueGlyph.issue : PullRequestGlyph.pullRequest,
      logo: false,
    };
  };
  return (
    <CatalogSection title={gt`Templates to try`} count={templates.length}>
      <ul className="grid gap-x-10 px-2 xl:grid-cols-2">
        {templates.map((template) => {
          const missing = template.needs
            .map((need) => ({ need, ...serviceFor(need) }))
            .find((each) => !each.connected);
          const chain = (
            <span aria-hidden className="flex w-36 shrink-0 items-center">
              {chainOf(template.graph({ issues: {}, pullRequests: {} })).map(([id, link]) => {
                const { Icon, logo } = iconOf(link);
                return (
                  <span key={id} className="flex items-center">
                    {id === AUTOMATION_TRIGGER_ID ? null : <span className="h-px w-2 bg-border" />}
                    <span
                      className={
                        logo
                          ? "flex size-7 items-center justify-center rounded-lg border text-foreground [&_svg]:size-3.5"
                          : "flex size-7 items-center justify-center rounded-lg border text-muted-foreground [&_svg]:size-3.5"
                      }
                    >
                      <Icon />
                    </span>
                  </span>
                );
              })}
            </span>
          );
          const text = (
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium">{template.name}</span>
              <span className="text-sm text-muted-foreground">{template.description}</span>
            </span>
          );
          return (
            <li key={template.key} className="border-b py-3">
              {missing === undefined ? (
                <button
                  type="button"
                  className="flex w-full items-center gap-4 rounded-lg text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() =>
                    props.onOpen(
                      template.name,
                      template.graph({
                        issues: serviceFor("issues").chosen,
                        pullRequests: serviceFor("pullRequests").chosen,
                      }),
                    )
                  }
                >
                  {chain}
                  {text}
                </button>
              ) : (
                <div className="flex items-center gap-4">
                  {chain}
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    {text}
                    <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm text-warning-foreground">
                      <span>
                        {missing.service === null
                          ? missing.need === "issues"
                            ? gt`No project has issues yet.`
                            : gt`No project has pull requests yet.`
                          : missing.toolMissing
                            ? gt`The tool for ${{ service: servicePresentation(missing.service).providerName }} is not installed.`
                            : gt`${{ service: servicePresentation(missing.service).providerName }} is not connected.`}
                      </span>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          void navigate({
                            to: "/settings/source-control",
                            search: { machine: props.environmentId },
                          })
                        }
                      >
                        {missing.toolMissing ? gt`See how to install it` : gt`Connect`}
                      </Button>
                    </span>
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </CatalogSection>
  );
}
