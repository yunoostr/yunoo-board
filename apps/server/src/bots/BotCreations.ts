// The one way a bot makes another: for its owner, who asked for it in the turn under way, and never
// with more than the bot that makes it. It only creates: nothing here changes a bot, deletes one or
// gives a right.
import {
  type Bot,
  type BOT_COLORS,
  type BotCreateInput,
  type BotDetails,
  BotId,
  type BotModel,
  BotStorageError,
  type OrchestrationV2ThreadShell,
  type RunId,
  type RuntimeMode,
  type ThreadId,
} from "@yunoo/contracts";
import {
  type BotLook,
  botLookOf,
  botPictureOf,
  EVERY_BOT_LOOK_PART,
  randomBotLook,
} from "@yunoo/shared/botLook";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { runtimeModeRank } from "../mcp/delegatedTaskModes.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { runsBots } from "./BotMainThread.ts";
import * as Bots from "./Bots.ts";
import { botModelSelection } from "./botTask.ts";
import { type NotTheOwner, ownerRequest } from "./ownerRequest.ts";
import * as Spaces from "./Spaces.ts";

/** Bots one request may make, so a bot that runs away does not make a hundred. */
const BOTS_PER_REQUEST = 5;
/** Names a refusal lists at most. */
const LISTED = 40;

/** What a bot asks for. What it leaves out is Yunoo's default, or what the bot itself has. */
export interface NewBot {
  readonly name: string;
  readonly role: string;
  readonly instructions: string;
  readonly look?: Partial<BotLook>;
  readonly projects?: ReadonlyArray<string>;
  /** The name of a model, as its provider writes it. */
  readonly model?: string;
  readonly effort?: string;
  readonly permissions?: RuntimeMode;
  readonly skills?: ReadonlyArray<string>;
}

export interface CreatedBot {
  readonly bot: Bot;
  /** The same request had made it already. */
  readonly existed: boolean;
  /** The skills it was given, and what it was asked to have and does not, in words for the owner. */
  readonly notes: ReadonlyArray<string>;
}

/** Why no bot was made, in words the bot can tell its owner. */
export class BotCreationRefusedError extends Schema.TaggedError<BotCreationRefusedError>()(
  "BotCreationRefusedError",
  { why: Schema.Literals(["denied", "invalid"]), message: Schema.String },
) {}
const denied = (message: string) => new BotCreationRefusedError({ why: "denied", message });
const invalid = (message: string) => new BotCreationRefusedError({ why: "invalid", message });

const OFF =
  "No bot was created: you are not allowed to create bots yet. Tell the user that they can allow it on your page, under Settings, with “Can create bots”, then ask you again here.";
const NOT_THE_OWNER: { readonly [why in NotTheOwner]: string } = {
  "not-asked":
    "No bot was created: you create one only when the user asks for it themselves, and they did not write to you in this turn. If a new bot would help, say which one and why, and ask them to ask you for it.",
  mixed:
    "No bot was created: another bot or an automation also wrote to you in this turn, so it is not sure that the request is the user's. Tell the user so, and ask them to ask you again here.",
  "opened-by-other":
    "No bot was created: an automation opened this conversation, not the user. Ask the user to ask you for it in your main conversation.",
  subagent:
    "No bot was created: only the bot the user talks to creates one. Hand the idea back to it.",
};

const NotesJson = Schema.fromJsonString(Schema.Array(Schema.String));
const encodeNotes = Schema.encodeEffect(NotesJson);
const decodeClaims = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      nameKey: Schema.String,
      botId: BotId,
      botCreatedAt: Schema.String,
      notes: NotesJson,
      done: Schema.BooleanFromBit,
    }),
  ),
);

const decodeColumns = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ table: Schema.String, column: Schema.String })),
);

/** What shows nothing in a name: marks of direction, joiners, fillers. A space is not one. */
const UNSEEN = /(?!\s)\p{Cc}|[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;
/** Two names a person would read as one. */
const nameKey = (name: string) =>
  // Some letters become an unseen one, or two marks, on the way.
  name
    .replace(UNSEEN, "")
    .normalize("NFKC")
    .replace(UNSEEN, "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const listed = (names: ReadonlyArray<string>) =>
  names.length === 0
    ? "none"
    : `${names.slice(0, LISTED).join(", ")}${names.length > LISTED ? ", and others" : ""}`;
const lowest = (...modes: ReadonlyArray<RuntimeMode>) =>
  modes.reduce((low, mode) => (runtimeModeRank(mode) < runtimeModeRank(low) ? mode : low));
const MODE_NAMES: { readonly [mode in RuntimeMode]: string } = {
  "approval-required": "Supervised",
  "auto-accept-edits": "Auto-accept edits",
  auto: "Auto",
  "full-access": "Full access",
};

export class BotCreations extends Context.Service<
  BotCreations,
  {
    /**
     * Makes a bot for the owner, who asked the bot of `threadId` for it. The same name in the same
     * request gives the bot already made. `ceiling` is the broadest mode threads may run in here.
     */
    readonly create: (
      threadId: ThreadId,
      input: NewBot,
      ceiling?: RuntimeMode,
    ) => Effect.Effect<CreatedBot, BotCreationRefusedError | BotStorageError>;
  }
>()("yunoo/bots/BotCreations") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Bots.Bots;
  const spaces = yield* Spaces.Spaces;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  // One at a time: two calls of one request see each other's bot.
  const lock = yield* Semaphore.make(1);
  const unread = (cause: BotStorageError["cause"]) =>
    new BotStorageError({ operation: "read", cause });
  const unwritten = (cause: BotStorageError["cause"]) =>
    new BotStorageError({ operation: "write", cause });

  /** The bot of the thread and the request it is at, or why it creates no bot now. */
  const asked = Effect.fnUntraced(function* (threadId: ThreadId) {
    const thread = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(unread));
    if (thread?.botId === undefined) return yield* denied("Only a bot's own task creates a bot.");
    const maker = yield* bots.get(thread.botId).pipe(Effect.mapError(unread));
    if (maker.createsBots !== true) return yield* denied(OFF);
    if (thread.interactionMode === "plan") {
      return yield* denied("No bot was created: this conversation is in plan mode.");
    }
    const request = yield* ownerRequest(thread, maker.mainThreadId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
      Effect.mapError(unread),
    );
    if (request.type === "refused") return yield* denied(NOT_THE_OWNER[request.why]);
    return { maker, thread, runId: request.runId };
  });

  const modelOf = Effect.fnUntraced(function* (
    input: NewBot,
    thread: OrchestrationV2ThreadShell,
  ): Effect.fn.Return<typeof BotModel.Type | null, BotCreationRefusedError> {
    if (input.model === undefined) {
      return input.effort === undefined
        ? null
        : yield* invalid("No bot was created: choose a model to go with the effort.");
    }
    const ready = yield* providers.getProviders;
    const wanted = input.model.trim().toLowerCase();
    const offers = ready.filter(runsBots).toSorted(
      // The maker's own provider first, when two have the model.
      (left, right) =>
        Number(right.instanceId === thread.providerInstanceId) -
        Number(left.instanceId === thread.providerInstanceId),
    );
    for (const { instanceId, models } of offers) {
      const model = models.find(({ slug }) => slug.toLowerCase() === wanted)?.slug;
      if (model !== undefined) return { instanceId, model };
    }
    return yield* invalid(
      `No bot was created: no model here is called “${input.model}”. There are: ${listed([
        ...new Set(offers.flatMap(({ models }) => models.map(({ slug }) => slug))),
      ])}.`,
    );
  });

  const lookOf = Effect.fnUntraced(function* (look: Partial<BotLook> = {}) {
    const worn = (yield* bots.list).bots.flatMap(({ picture }) =>
      picture.kind === "yunoo" ? [botLookOf(picture).color] : [],
    ) satisfies ReadonlyArray<(typeof BOT_COLORS)[number]>;
    const draws = [yield* Random.next, yield* Random.next, yield* Random.next];
    const drawn = randomBotLook({
      current: { shape: "round", color: "#38a8f5", accessory: "none" },
      taken: worn,
      parts: EVERY_BOT_LOOK_PART,
      random: () => draws.pop() ?? 0,
    });
    return botPictureOf({ ...drawn, ...look });
  });

  /** What the bot is made with, and what was asked for and left out. */
  const resolved = Effect.fnUntraced(function* (
    input: NewBot,
    maker: BotDetails,
    thread: OrchestrationV2ThreadShell,
    ceiling: RuntimeMode | undefined,
  ) {
    const notes: Array<string> = [];
    const most = lowest(maker.permissions, thread.runtimeMode, ceiling ?? "full-access");
    const permissions = lowest(input.permissions ?? most, most);
    if (input.permissions !== undefined && permissions !== input.permissions) {
      notes.push(
        `It has the permissions ${MODE_NAMES[permissions]}, not ${MODE_NAMES[input.permissions]}: a new bot never has more than you do now.`,
      );
    }
    const wanted = [...new Set(input.projects ?? [])];
    const given = maker.projects.filter((id) => wanted.includes(id));
    const others = wanted.length - given.length;
    if (others > 0) {
      notes.push(
        `${others === 1 ? "One project was" : `${others} projects were`} not given: a new bot only gets projects you work on yourself.`,
      );
    }
    const skills = [...new Set(input.skills ?? [])];
    if (skills.length > 0) {
      const shells =
        given.length === 0
          ? []
          : yield* projects.listShells({ projectIds: given }).pipe(Effect.mapError(unread));
      const library = yield* bots.skillLibrary({
        projectRoots: shells.map(({ workspaceRoot }) => workspaceRoot),
      });
      // One that only sits in a bot's folder is that bot's own.
      const shared = library
        .filter(({ versions }) => versions.some(({ botId }) => botId === undefined))
        .map(({ name }) => name);
      const missing = skills.filter((name) => !shared.includes(name));
      if (missing.length > 0) {
        return yield* invalid(
          `No bot was created: these skills cannot be given to a new bot: ${listed(missing)}. These can: ${listed(shared)}.`,
        );
      }
      // It may be one its maker does not have.
      notes.push(`It was given these skills: ${skills.join(", ")}.`);
    }
    const model = yield* modelOf(input, thread);
    const create: BotCreateInput = {
      name: input.name,
      role: input.role,
      instructions: input.instructions,
      picture: yield* lookOf(input.look),
      projects: given,
      model,
      effort: input.effort ?? null,
      permissions,
      skills,
      spaceId: yield* spaces.ofBot(maker.id).pipe(Effect.mapError(unread)),
    };
    if (model !== null) {
      yield* botModelSelection({ name: input.name, model, effort: create.effort ?? null }, model, [
        ...(yield* providers.getProviders),
      ]).pipe(Effect.mapError((error) => invalid(`No bot was created: ${error.message}`)));
    }
    return { create, notes };
  });

  /**
   * What still names a bot that is gone: a new one of that id would answer for it. Every table with
   * a bot in a column, whichever they are, then what names one inside its JSON.
   */
  const isUsed = Effect.fnUntraced(function* (id: string) {
    const columns = yield* sql`
      SELECT held.name AS "table", field.name AS "column"
      FROM sqlite_master AS held JOIN pragma_table_info(held.name) AS field
      WHERE held.type = 'table' AND field.name IN ('bot_id', 'from_bot_id', 'to_bot_id')
    `.pipe(Effect.flatMap(decodeColumns), Effect.mapError(unread));
    const quoted = `"${id}"`;
    const named = yield* Effect.forEach(
      [
        ...columns.map(
          ({ column, table }) =>
            sql`SELECT 1 FROM ${sql(table)} WHERE ${sql(column)} = ${id} LIMIT 1`,
        ),
        sql`
          SELECT 1 FROM orchestration_v2_projection_threads
          WHERE json_extract(payload_json, '$.botId') = ${id}
            OR json_extract(payload_json, '$.originBot.botId') = ${id}
          LIMIT 1
        `,
        sql`SELECT 1 FROM automations WHERE instr(draft_json, ${quoted}) > 0 LIMIT 1`,
        sql`SELECT 1 FROM automation_versions WHERE instr(graph_json, ${quoted}) > 0 LIMIT 1`,
      ],
      Effect.map((rows) => rows.length > 0),
    ).pipe(Effect.mapError(unread));
    if (named.includes(true)) return true;
    const { groups, ungrouped } = yield* bots.layout;
    return [...ungrouped, ...groups.flatMap(({ botIds }) => botIds)].some((botId) => botId === id);
  });

  const claimsOf = (runId: RunId) =>
    sql`
      SELECT name_key AS "nameKey", bot_id AS "botId", bot_created_at AS "botCreatedAt",
        notes_json AS "notes", done
      FROM bot_creations WHERE request_run_id = ${runId}
    `.pipe(Effect.flatMap(decodeClaims), Effect.mapError(unread));

  const create: BotCreations["Service"]["create"] = Effect.fn("BotCreations.create")(
    function* (threadId, given, ceiling) {
      const { maker, runId, thread } = yield* asked(threadId);
      const input = { ...given, name: oneLine(given.name), role: oneLine(given.role) };
      const key = nameKey(input.name);
      if (key === "") return yield* invalid("No bot was created: give it a name.");
      const here = sql`request_run_id = ${runId} AND name_key = ${key}`;
      const settled = sql`UPDATE bot_creations SET done = 1 WHERE ${here}`.pipe(
        Effect.ignoreCause({ log: true }),
      );
      const claims = yield* claimsOf(runId);
      const claim = claims.find((each) => each.nameKey === key);
      const all = (yield* bots.list).bots;
      if (claim !== undefined) {
        const made = all.find(
          ({ createdAt, id }) => id === claim.botId && createdAt === claim.botCreatedAt,
        );
        if (made !== undefined) {
          if (!claim.done) yield* settled;
          return { bot: made, existed: true, notes: claim.notes };
        }
        if (claim.done) {
          return yield* denied(
            `No bot was created: you made “${input.name}” for this request, and it was deleted since. If the user wants it back, they ask you again.`,
          );
        }
        // The server stopped before the bot was there: this makes it.
        yield* sql`DELETE FROM bot_creations WHERE ${here}`.pipe(Effect.mapError(unwritten));
      }
      if (claims.filter((each) => each !== claim).length >= BOTS_PER_REQUEST) {
        return yield* denied(
          `No bot was created: you made ${BOTS_PER_REQUEST} bots for this request, which is the most. Tell the user which ones, and that they can ask you for others.`,
        );
      }
      const isTaken = (known: ReadonlyArray<Bot>) =>
        known.some(({ name }) => nameKey(name) === key);
      const taken = invalid(
        `No bot was created: a bot is already called “${input.name}”. Choose another name, or ask the user.`,
      );
      if (isTaken(all)) return yield* taken;
      const { create, notes } = yield* resolved(input, maker, thread, ceiling);
      const notesJson = yield* encodeNotes(notes).pipe(Effect.mapError(unwritten));
      const bot = yield* spaces
        .createAskedBot(create, {
          isUsed,
          // No bot changes meanwhile: what the owner took back a moment ago counts.
          claim: Effect.fnUntraced(function* (next) {
            const now = yield* asked(threadId);
            if (now.runId !== runId) return yield* denied(NOT_THE_OWNER["not-asked"]);
            const most = lowest(now.maker.permissions, now.thread.runtimeMode);
            if (
              lowest(next.permissions, most) !== next.permissions ||
              next.projects.some((id) => !now.maker.projects.includes(id))
            ) {
              return yield* denied(
                "No bot was created: the user changed what you may do in the meantime. Try once more.",
              );
            }
            if (isTaken((yield* bots.list).bots)) return yield* taken;
            yield* sql`
                INSERT INTO bot_creations
                  (request_run_id, name_key, bot_id, bot_created_at, made_by, thread_id, notes_json)
                VALUES (${runId}, ${key}, ${next.id}, ${next.createdAt}, ${maker.id}, ${threadId},
                  ${notesJson})
              `.pipe(Effect.mapError(unwritten));
          }),
        })
        .pipe(
          Effect.onError(() =>
            sql`DELETE FROM bot_creations WHERE ${here} AND done = 0`.pipe(Effect.ignore),
          ),
        );
      // It is there: without this mark, a bot deleted later could be made again by the same request.
      yield* settled;
      return { bot, existed: false, notes };
    },
    // A caller that hangs up leaves no half: the bot is made and noted, or it is not.
    (effect) => Effect.uninterruptible(lock.withPermits(1)(effect)),
  );

  return BotCreations.of({ create });
});

export const layer = Layer.effect(BotCreations, make);
