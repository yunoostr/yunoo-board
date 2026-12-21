import { type EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";
import { EnvironmentId, InboxItem } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { InboxDecision } from "../inbox/InboxDecision";
import { InboxDecisionView } from "../inbox/InboxDecisionView";
import { InboxReport } from "../inbox/InboxItemScreen";
import { InboxRow } from "../inbox/InboxRow";

const environmentId = EnvironmentId.make("catalog-environment");
const BOT_NAMES: Record<string, string> = { arthur: "Arthur", romane: "Romane" };
const botName = (botId: string | null) => (botId === null ? null : (BOT_NAMES[botId] ?? null));

const base = {
  threadId: "catalog-thread",
  botId: "romane",
  projectId: "catalog-project",
  title: "Date picker",
  createdAt: "2026-12-19T10:48:00.000Z",
  readAt: null,
  doneAt: null,
};

const decode = Schema.decodeSync(InboxItem);
const entry = (item: InboxItem): EnvironmentInboxItem => ({ environmentId, item });

const question = entry(
  decode({
    ...base,
    id: "catalog-question",
    kind: "question",
    requestId: "catalog-request",
    responseCapability: "live",
    summary: "Romane needs a choice before she continues the migration.",
    questions: [
      {
        id: "q1",
        header: "Migration",
        question: "Which way do I run the migration?",
        options: [
          {
            label: "Before the deploy (Recommended)",
            description: "Locks the table for a minute.",
          },
          { label: "After the deploy", description: "The old code keeps reading the old column." },
        ],
      },
    ],
    ask: { type: "answer", recommended: { q1: [0] } },
  }),
);

// A bot's report, in Markdown: the list shows its first line and an excerpt, the page renders it.
const REPORT_TEXT = [
  "**New article B004**: periodic checks of a public building.",
  "",
  "- Preview: https://acme.dev/blog/preview/periodic-checks",
  "- Angle: the [labour code](https://acme.dev/code) adds checks the building rules miss.",
  "- `GZ 30` is repealed since 2026-01-01.",
].join("\n");
const report = decode({
  ...base,
  id: "catalog-report",
  kind: "task-done",
  title: "Daily report",
  summary: "**New article B004**: periodic checks of a public building.",
  result: REPORT_TEXT,
});

// A bot's message before its questions, and questions that start with the same context: as
// ClaudeAdapterV2 maps AskUserQuestion, each question's text is its id.
const CONTEXT =
  "COU-875 is merged ([PR #367](https://github.com/acme/app/pull/367)). The coordinator thread is gone.";
const START = `${CONTEXT} Do I start the remaining tickets?`;
const REPORT = `${CONTEXT} Do I send the final report to Hugo?`;
const questionsWithContext = entry(
  decode({
    ...base,
    id: "catalog-questions-context",
    kind: "question",
    requestId: "catalog-request-context",
    responseCapability: "live",
    summary:
      "Where things stand:\n\n- **COU-876** and **COU-873** have no thread\n- No Firefox ticket is running",
    questions: [
      {
        id: START,
        header: "Tickets",
        question: START,
        multiSelect: true,
        options: [
          { label: "COU-876", description: "COU-876" },
          { label: "COU-873", description: "COU-873" },
        ],
      },
      {
        id: REPORT,
        header: "Report",
        question: REPORT,
        options: [
          { label: "Once the Firefox tickets ship", description: "Once the Firefox tickets ship" },
          { label: "No report", description: "No report" },
        ],
      },
    ],
    ask: { type: "answer" },
  }),
);

const approval = entry(
  decode({
    ...base,
    id: "catalog-approval",
    kind: "approval",
    requestId: "catalog-approval-request",
    requestKind: "command",
    command: "pnpm run db:migrate",
    reason: "Applies the migration to the local database.",
    worktreePath: null,
    runtimeMode: "approval-required",
    options: [{ decision: "accept", label: "Allow" }],
    projectRules: { rules: ["Bash(pnpm run db:migrate:*)"], file: ".claude/settings.local.json" },
    summary: "pnpm run db:migrate",
    ask: { type: "approve" },
  }),
);

const pullRequestReady = entry(
  decode({
    ...base,
    id: "catalog-pull-request",
    kind: "pr-ready",
    summary: "",
    ticket: {
      source: "issue",
      key: "COU-859",
      label: "COU-859",
      title: "Date picker",
      url: null,
    },
    pullRequest: {
      url: "https://github.com/acme/app/pull/362",
      host: "github.com",
      repository: "acme/app",
      number: 362,
      title: "Add the date picker",
      headBranch: "arthur/date-picker",
      baseBranch: "main",
      reviewDecision: "approved",
      additions: 214,
      deletions: 31,
      changedFiles: 9,
      headSha: "9f3c2d1",
    },
    ask: { type: "merge", number: 362 },
  }),
);

const betweenBots = entry(
  decode({
    ...base,
    id: "catalog-between-bots",
    kind: "between-bots",
    exchangeId: "catalog-exchange",
    messages: [],
    summary: "Arthur and Romane reached their message limit on the date picker review.",
    ask: { type: "let-continue", fromBotId: "arthur", toBotId: "romane" },
  }),
);

const issuePlan = entry(
  decode({
    ...base,
    id: "catalog-issue-plan",
    kind: "issue-plan",
    issueId: "catalog-issue",
    identifier: "COU-859",
    plan: "1. Add the picker.\n2. Wire it to the form.",
    summary: "Romane posted her plan for COU-859.",
    ask: { type: "approve-plan", identifier: "COU-859" },
  }),
);

function Fiche(props: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <View className="gap-3">
      <AppText className="px-1 text-lg font-yunoo-semibold">{props.title}</AppText>
      <View className="rounded-3xl border border-border-subtle bg-card py-5">{props.children}</View>
    </View>
  );
}

const noop = () => undefined;

/** The decision block of every kind of item, in the layouts and states the app shows it. */
export function InboxDecisionCatalog() {
  return (
    <View className="gap-6">
      <Fiche title="Rows">
        <View className="px-5">
          <InboxRow environmentId={environmentId} item={report} done={false} onPress={noop} />
          <InboxRow
            environmentId={environmentId}
            item={question.item}
            done={false}
            onPress={noop}
          />
        </View>
      </Fiche>
      <Fiche title="Report">
        <InboxReport environmentId={environmentId} item={report} />
      </Fiche>
      <Fiche title="Question">
        <InboxDecision entry={question} layout="stack" botName={botName} />
      </Fiche>
      <Fiche title="Questions with context">
        <InboxDecision entry={questionsWithContext} layout="stack" botName={botName} />
      </Fiche>
      <Fiche title="Approval">
        <InboxDecision entry={approval} layout="stack" botName={botName} />
      </Fiche>
      <Fiche title="Pull request ready">
        <InboxDecision entry={pullRequestReady} layout="stack" botName={botName} />
      </Fiche>
      <Fiche title="Between bots">
        <InboxDecision entry={betweenBots} layout="stack" botName={botName} />
      </Fiche>
      <Fiche title="Issue plan">
        <InboxDecision entry={issuePlan} layout="stack" botName={botName} />
      </Fiche>
      <Fiche title="Row layout, as in a chat">
        <InboxDecision entry={pullRequestReady} layout="row" botName={botName} />
      </Fiche>
      <Fiche title="Machine offline">
        <InboxDecisionView
          layout="stack"
          question="Merge PR #362?"
          questions={null}
          context={null}
          onOpenLink={noop}
          primary={{ label: "Merge", onPress: noop }}
          reply={{
            placeholder: "Your reply to Romane",
            restored: undefined,
            onSend: async () => true,
          }}
          stop={{ label: "Stop", onPress: noop }}
          disabled={false}
          notice="portable is offline."
          error={null}
        />
      </Fiche>
      <Fiche title="Failed send">
        <InboxDecisionView
          layout="stack"
          question="Merge PR #362?"
          questions={null}
          context={null}
          onOpenLink={noop}
          primary={{ label: "Merge", onPress: noop }}
          reply={{
            placeholder: "Your reply to Romane",
            restored: "Wait for Léa's review",
            onSend: async () => false,
          }}
          disabled={false}
          notice={null}
          error="The answer was not sent"
        />
      </Fiche>
    </View>
  );
}
