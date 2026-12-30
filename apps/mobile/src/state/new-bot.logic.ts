import { completeBotLayout, moveBotInLayout } from "@yunoo/client-runtime/state/bots";
import type {
  Bot,
  BotCreateInput,
  BotGroupId,
  BotId,
  BotLayout,
  EnvironmentId,
  SpaceId,
} from "@yunoo/contracts";

/** A connected environment New bot can offer, and whether this session may create a bot there. */
export interface BotCreationOption {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly canCreate: boolean;
}

/**
 * Where New bot creates: the environment the user picked while it still allows it, else the one
 * the Bots tab shows, else the first that allows it. Null when none does.
 */
export function resolveCreationEnvironmentId(
  options: ReadonlyArray<BotCreationOption>,
  chosen: EnvironmentId | null,
  selection: EnvironmentId | null,
): EnvironmentId | null {
  const allowed = options.filter((option) => option.canCreate);
  return (
    [chosen, selection].find((id) => allowed.some((option) => option.environmentId === id)) ??
    allowed[0]?.environmentId ??
    null
  );
}

/**
 * The layout with a new bot last in its group, or last of the ungrouped for a null group. Every
 * bot the layout already names stays where it is, whatever the list holds; a listed bot the
 * layout does not know comes last among the ungrouped.
 */
export function layoutWithNewBot(
  bots: ReadonlyArray<Pick<Bot, "id">>,
  layout: BotLayout,
  botId: BotId,
  groupId: BotGroupId | null,
): BotLayout {
  const known = new Set<BotId>([
    ...bots.map((bot) => bot.id),
    ...layout.ungrouped,
    ...layout.groups.flatMap((group) => group.botIds),
    botId,
  ]);
  const complete = completeBotLayout(
    [...known].map((id) => ({ id })),
    layout,
  );
  const group = complete.groups.find((entry) => entry.id === groupId);
  return moveBotInLayout(
    complete,
    botId,
    groupId,
    groupId === null ? complete.ungrouped.length : (group?.botIds.length ?? 0),
  );
}

export interface NewBotRequest {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly role: string;
  readonly picture: NonNullable<BotCreateInput["picture"]>;
  readonly group: { readonly id: BotGroupId; readonly name: string } | null;
  /** The default one of the environment when absent. */
  readonly spaceId?: SpaceId | undefined;
}

export type NewBotOutcome =
  | { readonly status: "created" }
  /** The bot exists, but its group was not saved. */
  | { readonly status: "unplaced"; readonly groupName: string }
  /** `refused` by the server: no bot was created. Otherwise nobody knows. */
  | { readonly status: "failed"; readonly refused: boolean };

/** What is known of the tries to create, until the screen closes. */
interface BotCreationTries {
  /** Of the last try; null once the person picks another environment. */
  readonly last: Exclude<NewBotOutcome, { status: "created" }> | null;
  /** Where a try got no answer: the bot may be there, whatever becomes of the next ones. */
  readonly unanswered: ReadonlyArray<Pick<BotCreationOption, "environmentId" | "label">>;
  /** The last of those, which no other replaces on its own, only the person. */
  readonly pinnedId: EnvironmentId | null;
}

export const NO_CREATION_TRIES: BotCreationTries = { last: null, unanswered: [], pinnedId: null };

export function afterCreationTry(
  before: BotCreationTries,
  environment: BotCreationTries["unanswered"][number],
  outcome: Exclude<NewBotOutcome, { status: "created" }>,
): BotCreationTries {
  if (outcome.status === "unplaced" || outcome.refused) return { ...before, last: outcome };
  const { environmentId } = environment;
  return {
    last: outcome,
    unanswered: before.unanswered.some((entry) => entry.environmentId === environmentId)
      ? before.unanswered
      : [...before.unanswered, environment],
    pinnedId: environmentId,
  };
}

/** Another environment can be picked, but the bot may still be where a try got no answer. */
export const afterEnvironmentChoice = (before: BotCreationTries): BotCreationTries => ({
  ...before,
  last: null,
  pinnedId: null,
});

type BotCreationNotice =
  | { readonly kind: "unplaced"; readonly groupName: string }
  /** Every try was refused: no bot was created. */
  | { readonly kind: "refused" }
  /** `labels`: the environments the bot may be on. */
  | {
      readonly kind: "unanswered" | "refused-after-unanswered";
      readonly labels: ReadonlyArray<string>;
    };

export function creationNotice({ last, unanswered }: BotCreationTries): BotCreationNotice | null {
  if (last?.status === "unplaced") return { kind: "unplaced", groupName: last.groupName };
  const refused = last?.refused === true;
  if (unanswered.length === 0) return refused ? { kind: "refused" } : null;
  return {
    kind: refused ? "refused-after-unanswered" : "unanswered",
    labels: unanswered.map((entry) => entry.label),
  };
}

/** What an environment holds right now; null while the server has not sent it. */
export interface EnvironmentBotsSnapshot {
  readonly bots: ReadonlyArray<Pick<Bot, "id" | "name">> | null;
  readonly layout: BotLayout | null;
}

/** A create without an answer: the reply may have been lost after the server made the bot. */
interface FailedCreate {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  /** The bots before the first try; null when the list had not arrived, so no copy can be told. */
  readonly knownIds: ReadonlySet<BotId> | null;
}

/** What the creation remembers between two presses of Create. */
export interface BotCreationMemory {
  failed: FailedCreate | null;
  running: Promise<NewBotOutcome> | null;
}

export const newBotCreationMemory = (): BotCreationMemory => ({ failed: null, running: null });

export interface BotCreationDeps {
  readonly create: (
    environmentId: EnvironmentId,
    input: BotCreateInput,
  ) => Promise<
    | { readonly status: "ok"; readonly id: BotId }
    | { readonly status: "failed"; readonly refused: boolean }
  >;
  /** The latest the environment sent, read when asked. */
  readonly read: (environmentId: EnvironmentId) => EnvironmentBotsSnapshot;
  readonly saveLayout: (environmentId: EnvironmentId, layout: BotLayout) => Promise<boolean>;
}

async function run(
  deps: BotCreationDeps,
  memory: BotCreationMemory,
  request: NewBotRequest,
): Promise<NewBotOutcome> {
  const { environmentId, group, name } = request;
  const before = deps.read(environmentId).bots;
  const failed =
    memory.failed?.environmentId === environmentId && memory.failed.name === name
      ? memory.failed
      : null;
  // After a failed try the bot may exist anyway: a new one with this name is that try's.
  let botId =
    failed?.knownIds == null
      ? null
      : (deps
          .read(environmentId)
          .bots?.find((bot) => bot.name === name && !failed.knownIds?.has(bot.id))?.id ?? null);
  if (botId === null) {
    const created = await deps.create(environmentId, {
      name,
      role: request.role,
      picture: request.picture,
      ...(request.spaceId === undefined ? {} : { spaceId: request.spaceId }),
    });
    if (created.status === "failed") {
      if (!created.refused) {
        memory.failed = {
          environmentId,
          name,
          knownIds: failed ? failed.knownIds : before && new Set(before.map((bot) => bot.id)),
        };
      }
      return { status: "failed", refused: created.refused };
    }
    botId = created.id;
  }
  memory.failed = null;
  if (group === null) return { status: "created" };
  // Read now, so a ranking made on the desktop in the meantime is not overwritten.
  const latest = deps.read(environmentId);
  if (latest.bots === null || latest.layout === null) {
    return { status: "unplaced", groupName: group.name };
  }
  const saved = await deps.saveLayout(
    environmentId,
    layoutWithNewBot(latest.bots, latest.layout, botId, group.id),
  );
  return saved ? { status: "created" } : { status: "unplaced", groupName: group.name };
}

/**
 * Creates the bot, then ranks it last in its group. A second call while one runs gets the same
 * answer and creates nothing; a create without an answer is checked against the environment's bots
 * before it is tried again.
 */
export function createAndPlaceBot(
  deps: BotCreationDeps,
  memory: BotCreationMemory,
  request: NewBotRequest,
): Promise<NewBotOutcome> {
  if (memory.running !== null) return memory.running;
  const running = run(deps, memory, request).finally(() => {
    memory.running = null;
  });
  memory.running = running;
  return running;
}
