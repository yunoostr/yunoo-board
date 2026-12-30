// What the owner does with what bots prepared: see it, apply it, take it as their own draft or
// refuse it. Never given to a bot, whose tool has `AutomationProposals` alone.
import {
  type Automation,
  AutomationConflictError,
  type AutomationGetInput,
  AutomationNotFoundError,
  type AutomationProposal,
  type AutomationProposalApplyInput,
  type AutomationProposalDecideInput,
  type AutomationProposalList,
  type AutomationPublishLoss,
  automationProblems,
  AutomationsDisabledError,
  AutomationStorageError,
  type BotId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import * as Rows from "./proposalRows.ts";

export class AutomationReview extends Context.Service<
  AutomationReview,
  {
    /** What waits for the owner, then again on each change. */
    readonly list: Stream.Stream<
      AutomationProposalList,
      AutomationsDisabledError | AutomationStorageError
    >;
    readonly get: (
      input: AutomationGetInput,
      mayRunCode: boolean,
    ) => Effect.Effect<AutomationProposal, Automations.AutomationError>;
    /**
     * Publishes what the owner was shown, whole or not at all. It turns nothing on: a new one is
     * off, and one that was paused stays so. Asked twice for the same, it is applied once.
     */
    readonly apply: (
      input: AutomationProposalApplyInput,
      mayRunCode: boolean,
    ) => Effect.Effect<Automation, Automations.AutomationError>;
    /** What applying it would give up of what waits to start the automation. */
    readonly loss: (
      input: AutomationProposalDecideInput,
    ) => Effect.Effect<AutomationPublishLoss, Automations.AutomationError>;
    /** A new one becomes the owner's draft, under the same id. */
    readonly keep: (
      input: AutomationProposalDecideInput,
    ) => Effect.Effect<Automation, Automations.AutomationError>;
    /** Drops what the owner was shown, out of date or not. Asked twice for the same, it is done. */
    readonly refuse: (
      input: AutomationProposalDecideInput,
    ) => Effect.Effect<void, Automations.AutomationError>;
    /**
     * A bot is deleted: the new ones it prepared stay as the owner's drafts, its changes to their
     * automations go. Done with the setting off too.
     */
    readonly forgetBot: (botId: BotId) => Effect.Effect<void, Automations.AutomationError>;
  }
>()("yunoo/automations/AutomationReview") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const automations = yield* Automations.Automations;
  const runs = yield* AutomationRuns.AutomationRuns;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const secrets = yield* KnownSecrets.mask;
  const stored = Effect.provideService(SqlClient.SqlClient, sql);

  const requireOn = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.automationsEnabled),
    Effect.orElseSucceed(() => false),
    Effect.flatMap((on) => (on ? Effect.void : Effect.fail(new AutomationsDisabledError()))),
  );

  const stampOf = (row: Rows.ProposalRow) =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(Rows.contentOf(row)))
      .pipe(Effect.map(Hex.encode), Effect.orDie);

  const transaction = <A>(
    change: Effect.Effect<A, Automations.AutomationError | SqlError.SqlError>,
  ) =>
    sql
      .withTransaction(change)
      .pipe(Effect.catchTags({ SqlError: (cause) => Effect.fail(Rows.writeFailed(cause)) }));

  const summaryOf = Effect.fnUntraced(function* (row: Rows.ProposalRow) {
    const thread = yield* threads
      .getThreadShell(row.threadId)
      .pipe(Effect.orElseSucceed(() => ({ deletedAt: null })));
    const { trigger, triggerProject, steps } = Automations.shownOf(row.graph);
    const mask = yield* secrets;
    return {
      id: row.id,
      isNew: row.automation === null,
      name: Rows.appliedName(row),
      botId: row.botId,
      threadId: thread === null || thread.deletedAt != null ? null : row.threadId,
      message: row.message === null ? null : mask.text(row.message),
      stamp: yield* stampOf(row),
      isStale: Rows.isStale(row),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      trigger,
      triggerProject,
      steps,
    };
  });

  const read = Effect.gen(function* () {
    const proposals = yield* Effect.forEach(yield* stored(Rows.allProposals()), summaryOf);
    const ended = yield* stored(Rows.proposalEnds(null));
    return { proposals, ended: ended.map(({ stamp: _stamp, ...end }) => end) };
  });

  /** The proposal, still as the owner was shown it and still made from what they have. */
  const asSeen = Effect.fnUntraced(function* ({ id, stamp }: AutomationProposalDecideInput) {
    const row = yield* stored(Rows.proposalOf(id));
    if (row === undefined) return yield* new AutomationNotFoundError({ id });
    if (Rows.isStale(row)) {
      return yield* new AutomationConflictError({
        what: row.baseVersion === row.ownVersion ? "draft" : "version",
      });
    }
    if ((yield* stampOf(row)) !== stamp) {
      return yield* new AutomationConflictError({ what: "proposal" });
    }
    return row;
  });

  /** Asked again for what was just done, from another window or after a lost answer: it is done. */
  const unlessDone =
    ({ id, stamp }: AutomationProposalDecideInput, outcome: Rows.ProposalOutcome) =>
    <R>(decided: Effect.Effect<Automation, Automations.AutomationError, R>) => {
      const orDone = Effect.fnUntraced(function* (
        error: AutomationNotFoundError | AutomationConflictError,
      ) {
        const [end] = yield* stored(Rows.proposalEnds(id));
        return end?.outcome === outcome && end.stamp === stamp
          ? yield* automations.find({ id })
          : yield* error;
      });
      return decided.pipe(
        Effect.catchTags({ AutomationNotFoundError: orDone, AutomationConflictError: orDone }),
      );
    };

  return AutomationReview.of({
    list: Stream.unwrap(
      Effect.as(
        requireOn,
        Stream.mapEffect(automations.touches, () => read),
      ),
    ),

    get: Effect.fn("AutomationReview.get")(function* ({ id }, mayRunCode) {
      yield* requireOn;
      const row = yield* stored(Rows.proposalOf(id));
      if (row === undefined) return yield* new AutomationNotFoundError({ id });
      const problems = [
        ...automationProblems(row.graph, { publishing: true }),
        ...(yield* runs.publishProblems(id, row.graph, mayRunCode)),
      ];
      return {
        ...(yield* summaryOf(row)),
        graph: row.graph,
        problems,
        lastTry:
          row.lastTry === null || row.triedAt === null
            ? null
            : { at: row.triedAt, result: AutomationRuns.maskedTry(yield* secrets, row.lastTry) },
        automation: row.automation === null ? null : yield* automations.find({ id }),
      };
    }),

    apply: Effect.fn("AutomationReview.apply")((input, mayRunCode) =>
      Effect.gen(function* () {
        yield* requireOn;
        const { id } = input;
        const seen = yield* asSeen(input);
        const isNew = seen.automation === null;
        return yield* runs.publish(
          {
            id,
            baseVersion: seen.baseVersion,
            revision: isNew ? 0 : (seen.baseRevision ?? 0) + 1,
            ...(input.agreed === undefined ? {} : { agreed: input.agreed }),
          },
          mayRunCode,
          {
            graph: seen.graph,
            isNew,
            // Read again there: what was checked is what is written.
            first: Effect.gen(function* () {
              const row = yield* asSeen(input);
              if (row.automation === null) {
                yield* automations.adopt({
                  id,
                  name: row.name,
                  graph: row.graph,
                  botId: row.botId,
                });
              } else {
                const graph = yield* Rows.encodeGraph(row.graph);
                const name = Rows.givenName(row);
                const now = DateTime.formatIso(yield* DateTime.now);
                yield* sql`
                  UPDATE automations SET
                    ${name === undefined ? sql`` : sql`name = ${name},`}
                    draft_json = ${graph},
                    draft_revision = draft_revision + 1, draft_updated_at = ${now},
                    updated_at = ${now}
                  WHERE automation_id = ${id}
                `;
              }
              yield* stored(Rows.endProposal(row, "applied", input.stamp));
            }).pipe(
              Effect.catchTags({
                SqlError: (cause) => Effect.fail(Rows.writeFailed(cause)),
                SchemaError: (cause) => Effect.fail(Rows.writeFailed(cause)),
              }),
            ),
          },
        );
      }).pipe(unlessDone(input, "applied")),
    ),

    loss: Effect.fn("AutomationReview.loss")(function* (input) {
      yield* requireOn;
      const { baseVersion, graph } = yield* asSeen(input);
      return yield* runs.publishLoss(input.id, { graph, baseVersion });
    }),

    keep: Effect.fn("AutomationReview.keep")((input) =>
      Effect.gen(function* () {
        yield* requireOn;
        yield* transaction(
          Effect.gen(function* () {
            const row = yield* asSeen(input);
            // A change to an automation is applied or refused: there is no draft to make of it.
            if (row.automation !== null) {
              return yield* new AutomationConflictError({ what: "proposal" });
            }
            yield* automations.adopt({
              id: row.id,
              name: row.name,
              graph: row.graph,
              botId: row.botId,
            });
            yield* stored(Rows.endProposal(row, "kept", input.stamp));
          }),
        );
        yield* automations.touched;
        return yield* automations.find({ id: input.id });
      }).pipe(unlessDone(input, "kept")),
    ),

    refuse: Effect.fn("AutomationReview.refuse")(function* ({ id, stamp }) {
      yield* requireOn;
      yield* transaction(
        Effect.gen(function* () {
          const row = yield* stored(Rows.proposalOf(id));
          // One the owner's own changes left behind is refused all the same.
          if (row !== undefined && (yield* stampOf(row)) === stamp) {
            return yield* stored(Rows.endProposal(row, "refused", stamp));
          }
          // Asked again for the same: it is done, whatever the bot has made since.
          const [end] = yield* stored(Rows.proposalEnds(id));
          if (end?.outcome === "refused" && end.stamp === stamp) return;
          return yield* row === undefined
            ? new AutomationNotFoundError({ id })
            : new AutomationConflictError({ what: "proposal" });
        }),
      );
      yield* automations.touched;
    }),

    forgetBot: Effect.fn("AutomationReview.forgetBot")(function* (botId) {
      yield* transaction(
        Effect.gen(function* () {
          for (const row of yield* stored(Rows.allProposals(botId))) {
            if (row.automation !== null) continue;
            yield* automations.adopt({
              id: row.id,
              name: row.name,
              graph: row.graph,
              botId: row.botId,
            });
            yield* stored(Rows.endProposal(row, "kept", null));
          }
          yield* sql`
            DELETE FROM automation_proposals
            WHERE bot_id = ${botId} AND automation_id IS NOT NULL
          `;
        }),
      );
      yield* automations.touched;
    }),
  });
});

export const layer = Layer.effect(AutomationReview, make);
