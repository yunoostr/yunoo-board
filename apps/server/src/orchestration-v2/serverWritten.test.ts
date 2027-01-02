import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Every place where the server writes in a thread as itself, and how `unattended`
 * (bots/threadChain.ts) knows what it writes. What it does not know, it refuses.
 */
const DECLARED: Readonly<Record<string, ReadonlyArray<string>>> = {
  "automations/AutomationAskBot.ts": ["AUTOMATION_DRAFT_THREAD_PREFIX"],
  "bots/BotChildReports.ts": ["the thread its notification names"],
  "bots/BotMail.ts": [
    "OWN_MESSAGE.answeredInPlace",
    "a reply: its sender, or its mail when the owner wrote it",
    "a task: its sender",
    "OWN_MESSAGE.mailUndelivered",
  ],
  "bots/BotMainThread.ts": ["no message"],
  "bots/SkillDrafts.ts": [
    "SKILL_DRAFT_THREAD_PREFIX",
    "SKILL_DRAFT_THREAD_PREFIX",
    "SKILL_TRIAL_THREAD_PREFIX",
  ],
  "bots/givenThread.ts": ["its notification"],
  "bots/silentTasks.ts": ["OWN_MESSAGE.silentRelaunch or OWN_MESSAGE.continueWithout"],
  "inbox/Inbox.ts": ["OWN_MESSAGE.merged"],
  "issues/IssueWork.ts": ["OWN_MESSAGE.issueTask", "OWN_MESSAGE.issueTask"],
  "orchestration-v2/DelegatedTaskQuestionReactor.ts": ["the thread its notification names"],
  "orchestration-v2/IdleCompactionService.ts": ["OWN_MESSAGE.idleCompaction"],
  "orchestration-v2/Orchestrator.ts": [
    "a watched pull request: its notification",
    "a link card: its notification",
    "OWN_MESSAGE.approvalFeedback",
    "OWN_MESSAGE.approvalFeedback, on screen",
    "OWN_MESSAGE.answer",
  ],
  "orchestration-v2/ProviderContinuationService.ts": [
    "the tasks of its delegatedCompletion",
    "background work: its notification",
  ],
  "orchestration-v2/RestartContinuation.ts": ["its notification"],
  "orchestration-v2/UsageLimitRecoveryWorker.ts": ["OWN_MESSAGE.limitResume"],
  "orchestration-v2/importedHistory.ts": [
    "not known: written elsewhere, refused until a person writes",
    "the same, on screen",
  ],
  "project/AgentSessionImporter.ts": ["no message of its own: see importedHistory.ts"],
  "serverRuntimeStartup.ts": ["no message"],
  "workflows/WorkflowAgentThreads.ts": [
    "a bot's thread: its workflowRun",
    "a message: fromWorkflow",
    "a thread: its workflowRun",
  ],
};

it.effect("each place where the server writes in a thread says how its message is known", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.join(import.meta.dirname, "..");
    const found: Record<string, number> = {};
    for (const entry of yield* fs.readDirectory(root, { recursive: true })) {
      const file = entry.replaceAll("\\", "/");
      if (!file.endsWith(".ts") || /\.test\.|testkit|(^|\/)testing\//u.test(file)) continue;
      const source = yield* fs.readFileString(path.join(root, entry));
      const places = source.match(/creationSource:[^,;}]*"server"/gu)?.length ?? 0;
      if (places > 0) found[file] = places;
    }
    assert.deepStrictEqual(
      found,
      Object.fromEntries(Object.entries(DECLARED).map(([file, known]) => [file, known.length])),
      "A place where the server writes in a thread was added or removed. Check that `unattended` " +
        "knows its message, with a case in proposerOf.orchestrator.test.ts, then declare it here.",
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
