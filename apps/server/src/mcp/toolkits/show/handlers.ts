import {
  type OrchestrationV2ShownTarget,
  type OrchestrationV2ThreadShell,
  OrchestratorMcpFailure,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ShownCards from "../../../orchestration-v2/ShownCards.ts";
import { expandHomePath } from "../../../os-jank.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as BotAccount from "../../../protect/BotAccount.ts";
import {
  ownPullRequestRepositories,
  pullRequestSyncKey,
} from "../../../pullRequest/pullRequestSyncKey.ts";
import * as PullRequestService from "../../../pullRequest/PullRequestService.ts";
import { resolveTarget } from "../../../pullRequest/pullRequestTarget.ts";
import { sourceControlDefinitions } from "../../../sourceControl/sourceControlDefinitions.ts";
import {
  threadPullRequestKeysEqual,
  threadPullRequestsOf,
} from "../../../sourceControl/threadPullRequests.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as KnownWorkspaces from "../../../workspace/KnownWorkspaces.ts";
import * as WorkspaceFileSystem from "../../../workspace/WorkspaceFileSystem.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller, unavailable } from "../../threadAccess.ts";
import { showInDesign } from "../design/handlers.ts";
import { ShowToolkit } from "./tools.ts";

const refuse = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

interface Shown {
  /** What tells it from the other things of its tool. */
  readonly key: string;
  readonly name: string;
  readonly target: OrchestrationV2ShownTarget;
}

/** The account of the bots, for a thread that runs as it. */
const botsAccountOf = Effect.fnUntraced(function* (shell: OrchestrationV2ThreadShell) {
  // Every call gets it from the bot tool guard (McpHttpServer.layerBotToolGuard).
  const account = Option.getOrUndefined(yield* Effect.serviceOption(BotAccount.BotAccount));
  return account?.bound(shell.id) === true ? account : undefined;
});

const projectOf = Effect.fnUntraced(function* (shell: OrchestrationV2ThreadShell) {
  const projects = yield* ProjectService.ProjectService;
  return Option.getOrUndefined(
    yield* projects.getById(shell.projectId).pipe(Effect.mapError(unavailable)),
  );
});

/** A file the bot may read by itself: any for one with full access, else one of its folder. */
const fileOf = Effect.fn("show.file")(function* (shell: OrchestrationV2ThreadShell, asked: string) {
  const path = yield* Path.Path;
  const folder = shell.worktreePath ?? (yield* projectOf(shell))?.workspaceRoot;
  if (folder === undefined) return yield* unavailable();
  const file = path.resolve(folder, yield* expandHomePath(asked));
  const botsAccount = yield* botsAccountOf(shell);
  if (botsAccount !== undefined) {
    yield* botsAccount
      .assertReadable(shell.id, file)
      .pipe(Effect.mapError((error) => refuse("invalid_request", error.message)));
  } else {
    if (shell.runtimeMode !== "full-access" && !KnownWorkspaces.isWithinRoot(path, file, folder)) {
      return yield* refuse(
        "capability_denied",
        "Without full access, you can only show files of your own folder.",
      );
    }
    const files = yield* WorkspaceFileSystem.WorkspaceFileSystem;
    const { entries } = yield* files.getMetadata({ paths: [file] });
    if (entries[0]?.kind !== "file") {
      return yield* refuse("invalid_request", `There is no file at ${file}.`);
    }
  }
  return {
    key: ShownCards.shownKey("file", file),
    name: path.basename(file),
    target: { tool: "file", path: file },
  } satisfies Shown;
});

const terminalOf = Effect.fn("show.terminal")(function* (
  shell: OrchestrationV2ThreadShell,
  asked: string,
) {
  const manager = yield* TerminalManager.TerminalManager;
  const open = (yield* manager.listMetadata).filter(({ threadId }) => threadId === shell.id);
  const terminal =
    open.find(({ terminalId }) => terminalId === asked) ??
    open.find(({ label }) => label.toLowerCase() === asked.toLowerCase());
  if (terminal === undefined) {
    const names = open.slice(0, 20).map(({ terminalId, label }) => `${terminalId} (${label})`);
    return yield* refuse(
      "invalid_request",
      names.length === 0
        ? "No terminal is open in this thread. The commands you run yourself are not in one."
        : `This thread has no such terminal. Open now: ${names.join(", ")}.`,
    );
  }
  const { terminalId, label } = terminal;
  return {
    key: ShownCards.shownKey("terminal", terminalId),
    name: label.trim() || terminalId,
    target: { tool: "terminal", terminalId },
  } satisfies Shown;
});

const pullRequestOf = Effect.fn("show.pullRequest")(function* (
  shell: OrchestrationV2ThreadShell,
  asked: string,
) {
  const project = yield* projectOf(shell);
  const identity = project?.repositoryIdentity;
  const number = /^#?(\d{1,9})$/.exec(asked.trim())?.[1];
  const found = yield* resolveTarget(
    number === undefined
      ? { url: asked }
      : {
          number: Number(number),
          repository:
            identity == null
              ? undefined
              : (sourceControlDefinitions.repositorySelector(identity) ?? undefined),
        },
    project,
  ).pipe(Effect.mapError((error) => refuse("invalid_request", error.message)));
  const { host, repository, url } = found;
  const link = threadPullRequestsOf(shell).find((each) => threadPullRequestKeysEqual(each, found));
  let title = link?.snapshot?.title;
  if (link === undefined) {
    const reference = { projectId: shell.projectId, host, repository, number: found.number };
    const own = pullRequestSyncKey(reference, identity);
    const isOwn = ownPullRequestRepositories(identity).some(
      ({ key }) => own !== null && own.host === key.host && own.repository === key.repository,
    );
    // Protected bots read no pull request through yunoo but those of their thread.
    if (!isOwn || (yield* botsAccountOf(shell)) !== undefined) {
      return yield* refuse(
        "capability_denied",
        "You can only show a pull request of this project, or one linked to this thread.",
      );
    }
    const pullRequests = yield* PullRequestService.PullRequestService;
    ({ title } = yield* pullRequests
      .summary(reference)
      .pipe(
        Effect.mapError(() =>
          refuse("invalid_request", `Pull request #${found.number} could not be read.`),
        ),
      ));
  }
  return {
    key: ShownCards.shownKey("pull-request", `${host}/${repository}/${found.number}`),
    name: `#${found.number}${title === undefined ? "" : ` ${title}`}`,
    target: { tool: "pull-request", url },
  } satisfies Shown;
});

const handlers = {
  show: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { design, file, changes, terminal, pullRequest } = input;
      const named = [design, file, changes, terminal, pullRequest].filter(
        (each) => each !== undefined,
      );
      if (named.length !== 1) {
        return yield* refuse("invalid_request", "Name exactly one thing to show.");
      }
      if (design !== undefined) {
        yield* showInDesign(design);
        return { shown: design };
      }
      const { caller: shell, scope } = yield* loadCaller();
      const runId = shell?.activeRunId ?? shell?.latestRunId ?? null;
      if (shell?.botId === undefined || runId === null || !scope.capabilities.has("bot-memory")) {
        return yield* refuse("capability_denied", "Only a bot's task can show something.");
      }
      const shown: Shown =
        file !== undefined
          ? yield* fileOf(shell, file)
          : terminal !== undefined
            ? yield* terminalOf(shell, terminal)
            : pullRequest !== undefined
              ? yield* pullRequestOf(shell, pullRequest)
              : { key: "changes", name: "Changes", target: { tool: "changes" } };
      const cards = yield* ShownCards.ShownCards;
      // Nothing but the card tells the screen what to open.
      if (!(yield* cards.write({ threadId: shell.id, runId, ...shown }))) {
        return yield* unavailable();
      }
      return { shown: shown.name };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof ShowToolkit.tools>;

export const layer = McpToolAccess.toLayer(ShowToolkit, handlers);
