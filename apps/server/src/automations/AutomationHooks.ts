import {
  AutomationCall,
  type AutomationCallWait,
  type AutomationGraph,
  AutomationGraphError,
  type AutomationHook,
  type AutomationHookInput,
  AutomationId,
  AutomationInternetError,
  AutomationNotFoundError,
  type AutomationKeepExampleInput,
  AutomationRunError,
  type AutomationSetHookInternetInput,
  type AutomationSetHookKeyInput,
  AutomationStorageError,
} from "@yunoo/contracts";
import { isCredentialName, secretPieces } from "@yunoo/shared/heldSecrets";
import { secretMask } from "@yunoo/shared/secretMask";
import { isWebhookKeyTooShort, WEBHOOK_KEY_MIN_LENGTH } from "@yunoo/shared/webhookKey";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as LogMask from "../observability/LogMask.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";
import { ServerStop } from "../serverStop.ts";
import {
  giveBackRateSlot,
  type RateWindow,
  takeRateSlot,
} from "../scheduledTasks/webhookRateLimit.ts";
import {
  parseWebhookBody,
  webhookQuery,
  type WebhookRequest,
} from "../scheduledTasks/webhookTemplate.ts";
import {
  constantTimeEquals,
  verifyKnownSignature,
  verifyWebhookSignature,
} from "../scheduledTasks/webhookVerification.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { exampleOf, withoutKey } from "./exampleCall.ts";
import { resentParts } from "./resentCall.ts";

/** Addresses of automations name a hook that starts with this; no other hook's id does. */
export const HOOK_PREFIX = "auto-";

export interface HookRequest extends Omit<WebhookRequest, "path"> {
  readonly hookId: string;
  readonly token: string;
  /** The body as it came: what a signature signs. */
  readonly body: Uint8Array;
  /** It came through the door: only an address its owner opened to the Internet takes it. */
  readonly isFromInternet?: boolean;
}

/** What the caller is told. `not_found` never says why: unknown, wrong, deleted or off. */
export type HookAnswer =
  | "accepted"
  | "duplicate"
  | "not_found"
  | "rejected_signature"
  | "disabled"
  | "rate_limited"
  | "queue_full"
  | "error";

/**
 * The addresses that start automations: each with its secret path, its signing key, and what a
 * call to it does. Neither secret is in a graph, a run, the history or a log.
 */
export class AutomationHooks extends Context.Service<
  AutomationHooks,
  {
    /** The address of an automation, made the first time. */
    readonly address: (
      input: AutomationHookInput,
    ) => Effect.Effect<AutomationHook, Automations.AutomationError>;
    /** Another address: the one before is unknown at once. */
    readonly rotate: (
      input: AutomationHookInput,
    ) => Effect.Effect<AutomationHook, Automations.AutomationError>;
    readonly setKey: (
      input: AutomationSetHookKeyInput,
    ) => Effect.Effect<AutomationHook, Automations.AutomationError>;
    /**
     * Opens an address to the Internet, or closes it. Opening one whose calls need no signature
     * asks for the owner's agreement.
     */
    readonly setInternet: (
      input: AutomationSetHookInternetInput,
    ) => Effect.Effect<AutomationHook, Automations.AutomationError | AutomationInternetError>;
    /** Whose address is open to the Internet, and whether one of those can take a call now. */
    readonly internet: Effect.Effect<
      {
        readonly open: ReadonlyArray<{
          readonly id: AutomationId;
          readonly allowsUnsigned: boolean;
        }>;
        readonly takesCalls: boolean;
      },
      AutomationStorageError
    >;
    /** Whether the address `hookId` is open to the Internet and can take a call now. */
    readonly takesFromInternet: (hookId: string) => Effect.Effect<boolean, AutomationStorageError>;
    /**
     * Closes `strangers`, open in the database but not opened on this server, and takes back the
     * agreement of `unagreed`, not given here. Those close too, unless their calls are signed.
     */
    readonly closeCopied: (
      strangers: ReadonlyArray<AutomationId>,
      unagreed: ReadonlyArray<AutomationId>,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Says that `internet` may have changed, beside what `Automations.touches` says. */
    readonly internetChanges: Stream.Stream<void>;
    readonly deliver: (request: HookRequest) => Effect.Effect<HookAnswer>;
    /**
     * Listens for one call, for as long as the stream is read and two minutes at most. It works
     * on a draft never published; an active automation starts on the call as on any other.
     */
    readonly waitForCall: (
      input: AutomationHookInput,
    ) => Stream.Stream<AutomationCallWait, Automations.AutomationError>;
    /** Keeps a call that a wait showed as the example its fields are inserted from. */
    readonly keepExample: (
      input: AutomationKeepExampleInput,
    ) => Effect.Effect<void, Automations.AutomationError | AutomationRunError>;
  }
>()("yunoo/automations/AutomationHooks") {}

type Received = Extract<AutomationCallWait, { readonly kind: "received" }>;
type CallTrigger = Extract<AutomationGraph["trigger"], { readonly type: "webhook" }>;

/** As long as scheduled tasks remember a delivery its service names. */
const SAME_ID_FOR = Duration.days(7);
/** A call with no id is told by what it says: a button says the same each time, so not for long. */
const SAME_CONTENT_FOR = Duration.minutes(2);
const WAIT_FOR = Duration.minutes(2);
/** How long a call a wait showed can still be kept as the example. */
const KEEPABLE_FOR = Duration.minutes(15);
/** An example is read each time its automation is edited or tried. */
const EXAMPLE_AT_MOST = 256 * 1024;
/** Deeper than any service sends; past it, reading the body could run out of stack. */
const NESTED_AT_MOST = 100;

/** Ids services put on a call and keep when they send it again, the most precise first. */
const DELIVERY_HEADERS = [
  "idempotency-key",
  "webhook-id",
  "svix-id",
  "x-github-delivery",
  "x-gitea-delivery",
  "linear-delivery",
];
/** Signatures made over the id of a call, each with the header that says it. */
const SIGNED_WITH_ID = [
  ["webhook-signature", "webhook-id"],
  ["svix-signature", "svix-id"],
] as const;

const decodeJson = Schema.decodeUnknownOption(Schema.Json);
const encodeCall = Schema.encodeEffect(Schema.fromJsonString(AutomationCall));
const isJsonObject = Schema.is(Schema.Record(Schema.String, Schema.Json));

const nestsTooDeep = (text: string) => {
  let depth = 0;
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (quoted) {
      if (char === "\\") at++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "[" || char === "{") {
      if (++depth > NESTED_AT_MOST) return true;
    } else if (char === "]" || char === "}") depth--;
  }
  return false;
};

const maskedJson = (value: Schema.Json, masked: (text: string) => string): Schema.Json => {
  if (typeof value === "string") return masked(value);
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map((each) => maskedJson(each, masked));
  return Object.fromEntries(
    Object.entries(value).map(([name, each]) => [masked(name), maskedJson(each, masked)]),
  );
};

/**
 * A request as steps may read it. The address and the key are masked in what is left: GitHub's
 * ping, for one, gives the whole address back in its body. They are masked again once the body and
 * the query are decoded, which can bring them back.
 */
const callOf = (
  request: HookRequest,
  receivedAt: string,
  secrets: ReadonlyArray<string>,
  signatureHeaders: ReadonlyArray<string>,
): AutomationCall => {
  const masked = secretMask(secrets).text;
  const bodyText = masked(request.bodyText);
  const headers = Object.fromEntries(
    Object.entries(request.headers).flatMap(([name, value]) =>
      isCredentialName(name) || signatureHeaders.includes(name) ? [] : [[name, masked(value)]],
    ),
  );
  const body = nestsTooDeep(bodyText)
    ? Option.none()
    : decodeJson(parseWebhookBody({ headers: request.headers, bodyText }));
  return {
    receivedAt,
    method: request.method,
    query: Object.fromEntries(
      Object.entries(webhookQuery(masked(request.query))).map(([name, value]) => [
        masked(name),
        masked(value),
      ]),
    ),
    headers,
    body: Option.match(body, {
      onNone: () => bodyText,
      onSome: (value) => maskedJson(value, masked),
    }),
  };
};

/** What a screen that waits for a call is told of it. */
const SHOWN_AS = {
  started: "started",
  held: "held",
  heldFull: "queueFull",
  skipped: "skipped",
  queueFull: "queueFull",
  duplicate: "duplicate",
  unsigned: "refused",
  paused: "refused",
  gone: "refused",
  stopping: "failed",
  failed: "failed",
} satisfies Record<AutomationRuns.CallOutcome | "failed", Received["outcome"]>;

const readFailed = (cause: SqlError.SqlError) =>
  new AutomationStorageError({ operation: "read", cause });
const writeFailed = (cause: SqlError.SqlError) =>
  new AutomationStorageError({ operation: "write", cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const mac = yield* Mac.Mac;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const stop = yield* ServerStop;
  const automations = yield* Automations.Automations;
  const runs = yield* AutomationRuns.AutomationRuns;
  const secrets = yield* KnownSecrets.mask;
  const refreshLogMask = yield* LogMask.refresh;

  // In memory, as scheduled tasks count theirs. `arrivals` gives its place back once a call is
  // found good, so it counts the bad ones; `accepted` counts the good ones. Full of bad ones, it
  // still lets a call signed well through.
  // ponytail: short lists per automation called since the server started, never dropped.
  const counters = () => ({
    arrivals: new Map<AutomationId, RateWindow>(),
    accepted: new Map<AutomationId, RateWindow>(),
  });
  // Apart: whoever floods an address from the Internet cuts off none of the owner's devices.
  const fromDevices = counters();
  const fromInternet = counters();
  const take = (
    windows: Map<AutomationId, RateWindow>,
    id: AutomationId,
    place: { readonly at: number },
  ) => {
    const [slot, window] = takeRateSlot(windows.get(id), place.at, place);
    windows.set(id, window);
    return slot;
  };

  /** The screens that wait for a call. The first one that comes takes them all. */
  const waiting = new Map<AutomationId, Set<Deferred.Deferred<Received>>>();
  const internetTouches = yield* PubSub.sliding<void>(1);
  const internetTouched = Effect.asVoid(PubSub.publish(internetTouches, undefined));
  /** The last call a wait showed, until it is kept as the example or too old. */
  const shown = new Map<
    AutomationId,
    { readonly callId: string; readonly json: string; readonly until: number }
  >();

  const show = Effect.fnUntraced(function* (
    id: AutomationId,
    screens: ReadonlySet<Deferred.Deferred<Received>>,
    received: Omit<Received, "kind" | "callId">,
    trigger: CallTrigger,
    nowMs: number,
  ) {
    for (const [each, { until }] of shown) if (until <= nowMs) shown.delete(each);
    const json = yield* encodeCall(received.call).pipe(Effect.orDie);
    const keepable = received.signature !== "invalid" && json.length <= EXAMPLE_AT_MOST;
    const callId = yield* random.uuidV4().pipe(Effect.orDie);
    if (keepable) {
      shown.set(id, { callId, json, until: nowMs + Duration.toMillis(KEEPABLE_FOR) });
    }
    const mask = yield* secrets;
    const event: Received = {
      kind: "received",
      ...received,
      // The example keeps what came: a run made on it reads what a call says.
      call: mask.json(exampleOf(received.call, trigger)),
      ...(keepable ? { callId } : {}),
    };
    yield* Effect.forEach(screens, (screen) => Deferred.succeed(screen, event));
  });

  const newToken = random.randomBytes(32).pipe(Effect.map(Base64Url.encode), Effect.orDie);

  const read = Effect.fn("AutomationHooks.read")(function* (id: AutomationId) {
    const [row] = yield* sql<{
      readonly hookId: string;
      readonly token: string;
      readonly hasKey: number;
      readonly isPublic: number;
      readonly allowsUnsigned: number;
    }>`
      SELECT hook_id AS "hookId", token, signing_key IS NOT NULL AS "hasKey",
        is_public AS "isPublic", allows_unsigned AS "allowsUnsigned"
      FROM automation_hooks WHERE automation_id = ${id}
    `.pipe(Effect.mapError(readFailed));
    if (row === undefined) return yield* new AutomationNotFoundError({ id });
    return {
      path: `/api/hooks/${encodeURIComponent(row.hookId)}/${row.token}`,
      hasKey: row.hasKey === 1,
      internet: { isOpen: row.isPublic === 1, allowsUnsigned: row.allowsUnsigned === 1 },
    } satisfies AutomationHook;
  });

  const ensure = Effect.fn("AutomationHooks.ensure")(function* (id: AutomationId) {
    yield* sql`
      INSERT INTO automation_hooks (automation_id, hook_id, token)
      SELECT automation_id, ${`${HOOK_PREFIX}${id}`}, ${yield* newToken}
      FROM automations WHERE automation_id = ${id}
      ON CONFLICT DO NOTHING
    `.pipe(Effect.mapError(writeFailed), Effect.andThen(refreshLogMask));
  });

  const address: AutomationHooks["Service"]["address"] = Effect.fn("AutomationHooks.address")(
    function* (input) {
      yield* automations.findPublished(input);
      yield* ensure(input.id);
      return yield* read(input.id);
    },
  );

  /** What starts it now, or what is about to when no call does yet. */
  const triggerOf = Effect.fnUntraced(function* (id: AutomationId) {
    const { published } = yield* automations.findPublished({ id });
    return published?.trigger?.type === "webhook"
      ? published.trigger
      : (yield* automations.find({ id })).draft.graph.trigger;
  });

  /** Whether a call is signed as `trigger` asks; one that needs no signature always is. */
  const signedFor = Effect.fnUntraced(
    function* (trigger: CallTrigger, key: string | null, request: HookRequest, nowMs: number) {
      if (trigger.verifySignature !== true) return true;
      if (key === null) return false;
      const { headers, body } = request;
      const signature = trigger.signature;
      if (signature === undefined) {
        return yield* verifyKnownSignature({ secret: key, headers, body, nowMs });
      }
      const encoding = signature.encoding;
      if (encoding !== "hex" && encoding !== "base64") return false;
      return yield* verifyWebhookSignature({
        signature: { header: signature.header, encoding, prefix: signature.prefix ?? "" },
        secret: key,
        headers,
        body,
      });
    },
    Effect.provideService(Mac.Mac, mac),
  );

  const digestOf = Effect.fnUntraced(function* (parts: ReadonlyArray<string>, body: Uint8Array) {
    // None of them holds a line break: they come from a request line or a header.
    const head = new TextEncoder().encode(`${parts.join("\n")}\n`);
    const whole = new Uint8Array(head.length + body.length);
    whole.set(head);
    whole.set(body, head.length);
    return Hex.encode(yield* digest.digest(Digest.sha256, whole));
  }, Effect.orDie);

  /** What tells a call from another: the id its service gives it, else all it says. */
  const sameness = Effect.fnUntraced(function* (
    request: HookRequest,
    body: Schema.Json,
    trigger: CallTrigger,
  ) {
    const { headers } = request;
    // Stripe names its event in the body only.
    const event =
      headers["stripe-signature"] !== undefined && isJsonObject(body) ? body["id"] : null;
    // The id a signature covers first: whoever holds a signed call can write any other.
    const names = [
      ...SIGNED_WITH_ID.flatMap(([signature, id]) =>
        headers[signature] === undefined ? [] : [id],
      ),
      ...DELIVERY_HEADERS,
    ];
    const id =
      typeof event === "string" && event !== ""
        ? ["stripe", event]
        : names.flatMap((header) => {
            const value = headers[header]?.trim() ?? "";
            return value === "" ? [] : [[header, value]];
          })[0];
    return id === undefined
      ? {
          callKey: yield* digestOf(resentParts(request, trigger.signature?.header), request.body),
          sameFor: SAME_CONTENT_FOR,
        }
      : { callKey: yield* digestOf(id, new Uint8Array()), sameFor: SAME_ID_FOR };
  });

  const isOn = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.automationsEnabled),
    Effect.orElseSucceed(() => false),
  );

  /** Whether the Internet may still call `id`, whose calls `trigger` says how to check. */
  const isOpenFor = Effect.fnUntraced(function* (id: AutomationId, trigger: CallTrigger) {
    const [row] = yield* sql<{ readonly allowsUnsigned: number }>`
      SELECT allows_unsigned AS "allowsUnsigned" FROM automation_hooks
      WHERE automation_id = ${id} AND is_public = 1
    `;
    return row !== undefined && (trigger.verifySignature === true || row.allowsUnsigned === 1);
  });

  const deliverKnown = Effect.fnUntraced(function* (
    id: AutomationId,
    key: string | null,
    token: string,
    request: HookRequest,
  ) {
    const { arrivals, accepted } = request.isFromInternet === true ? fromInternet : fromDevices;
    const mayStart = (trigger: CallTrigger) =>
      request.isFromInternet === true ? isOpenFor(id, trigger) : Effect.succeed(true);
    const now = yield* DateTime.now;
    const place = { at: DateTime.toEpochMillis(now) };
    const slot = take(arrivals, id, place);
    const tooMany = runs.noteCall(
      id,
      "refused",
      "More than 60 calls came in a minute.",
      "tooManyCalls",
    );
    const badlySigned = runs.noteCall(
      id,
      "refused",
      "The signature of the call is missing or wrong.",
      "badSignature",
    );
    const version = yield* automations.newest(id);
    const published = AutomationRuns.takesCalls(version) ? version?.graph.trigger : undefined;
    if (published?.type === "webhook" && !(yield* mayStart(published))) return "not_found" as const;
    const isSigned =
      published?.type === "webhook" && (yield* signedFor(published, key, request, place.at));
    // Past the limit, only its signature lets a call through, and any other costs nothing more.
    if (slot !== "allowed" && !(isSigned && published.verifySignature === true)) {
      if (slot === "first_rejected") yield* tooMany;
      return "rate_limited" as const;
    }
    // Only for the screens that show it: one that cannot be read keeps no call from what runs,
    // and they check it as the published version does.
    const draft = yield* automations.find({ id }).pipe(
      Effect.map((automation) => automation.draft.graph.trigger),
      Effect.catchTags({
        AutomationStorageError: (error) =>
          error.unreadable === true
            ? Effect.succeed(version?.graph.trigger ?? null)
            : Effect.fail(error),
      }),
    );
    const onScreen: CallTrigger = draft?.type === "webhook" ? draft : { type: "webhook" };
    const readBy = (trigger: AutomationGraph["trigger"] | undefined) =>
      callOf(
        request,
        DateTime.formatIso(now),
        key === null ? [token] : [token, key, ...secretPieces([key])],
        [trigger, onScreen].flatMap((each) =>
          each?.type === "webhook" && each.signature !== undefined
            ? [each.signature.header.toLowerCase()]
            : [],
        ),
      );
    let call: AutomationCall | undefined;
    // Read once it is asked for: a call signed wrong costs no more than its signature.
    const readCall = () => (call ??= readBy(published));
    // Taken before anything is waited for, so one call and no other answers these screens.
    const screens =
      published !== undefined || (yield* mayStart(onScreen)) ? waiting.get(id) : undefined;
    if (screens !== undefined) waiting.delete(id);
    const tell = Effect.fnUntraced(function* (outcome: Received["outcome"]) {
      if (screens === undefined) return;
      const good = yield* signedFor(onScreen, key, request, place.at);
      const signature =
        onScreen.verifySignature !== true ? "notChecked" : good ? "verified" : "invalid";
      yield* show(id, screens, { call: readCall(), signature, outcome }, onScreen, place.at);
    });
    if (version === undefined || published?.type !== "webhook") {
      if (screens === undefined) {
        yield* runs.noteCall(id, "refused", "A call came while the automation was off.", "off");
        return "disabled" as const;
      }
      if (yield* signedFor(onScreen, key, request, place.at)) {
        yield* tell("shown");
        return "accepted" as const;
      }
      yield* tell("refused");
      yield* badlySigned;
      return "rejected_signature" as const;
    }
    if (!isSigned) {
      yield* tell("refused");
      yield* badlySigned;
      return "rejected_signature" as const;
    }
    const window = arrivals.get(id);
    if (window !== undefined) arrivals.set(id, giveBackRateSlot(window, place, slot));
    const good = take(accepted, id, place);
    if (good !== "allowed") {
      if (good === "first_rejected") yield* tooMany;
      yield* tell("refused");
      return "rate_limited" as const;
    }
    let isClosed = false;
    const outcome = yield* runs
      .startOnCall({
        id,
        read: Effect.fnUntraced(function* (current) {
          const trigger = current.graph.trigger;
          if (trigger?.type !== "webhook") return null;
          isClosed = !(yield* mayStart(trigger).pipe(Effect.mapError(readFailed)));
          if (isClosed) return null;
          // Another version may have been published since: its own settings decide.
          if (current.version !== version.version) {
            if (!(yield* signedFor(trigger, key, request, place.at).pipe(Effect.orDie)))
              return null;
            call = readBy(trigger);
          }
          const read = readCall();
          const same =
            trigger.ignoreDuplicates === false
              ? { callKey: null, sameFor: SAME_CONTENT_FOR }
              : yield* sameness(request, read.body, trigger);
          return { call: read, ...same };
        }),
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("A call did not start its automation", cause).pipe(
            Effect.andThen(
              runs.noteCall(
                id,
                "refused",
                "It could not start. The service may call again.",
                "couldNotStart",
              ),
            ),
            Effect.as("failed" as const),
          ),
        ),
      );
    yield* tell(SHOWN_AS[outcome]);
    if (isClosed) return "not_found" as const;
    switch (outcome) {
      case "started":
      case "held":
      case "skipped":
        return "accepted" as const;
      case "duplicate":
        yield* runs.noteCall(id, "duplicate", "The same call came again.", "duplicate");
        return "duplicate" as const;
      case "queueFull":
        return "queue_full" as const;
      case "heldFull":
        yield* runs.noteCall(
          id,
          "refused",
          "Too many calls already wait for the automation to be turned back on.",
          "heldFull",
        );
        return "queue_full" as const;
      case "unsigned":
        yield* badlySigned;
        return "rejected_signature" as const;
      case "paused":
        return "disabled" as const;
      case "gone":
        return "not_found" as const;
      case "stopping":
      case "failed":
        return "error" as const;
    }
  });

  /** What a call that started nothing is told, once its automation may be deleted meanwhile. */
  const unlessDeleted = Effect.fnUntraced(function* (id: AutomationId, answer: HookAnswer) {
    // Accepted or not known to have started nothing, it is told so whatever comes after.
    if (answer !== "disabled" && answer !== "queue_full") return answer;
    const kept = yield* sql`SELECT 1 FROM automation_hooks WHERE automation_id = ${id}`;
    return kept.length === 0 ? "not_found" : answer;
  });

  const notDelivered = <E>(cause: Cause.Cause<E>) =>
    Effect.as(Effect.logWarning("A call to an automation failed", cause), "error" as const);

  /** The automation a call is for, or why it is for none. */
  const knownBy = Effect.fnUntraced(function* (request: HookRequest) {
    if (yield* stop.isShut) return "error" as const;
    if (!(yield* isOn)) return "not_found" as const;
    const [row] = yield* sql<{
      readonly id: AutomationId;
      readonly token: string;
      readonly key: string | null;
    }>`
      SELECT automation_id AS "id", token, signing_key AS "key"
      FROM automation_hooks WHERE hook_id = ${request.hookId}
        ${request.isFromInternet === true ? sql`AND is_public = 1` : sql``}
    `;
    // Compared all the same when there is none, so the time taken says nothing either.
    const right = yield* constantTimeEquals(request.token, row?.token ?? "").pipe(
      Effect.provideService(Digest.Digest, digest),
    );
    return row === undefined || !right ? ("not_found" as const) : row;
  });

  return AutomationHooks.of({
    address,

    rotate: Effect.fn("AutomationHooks.rotate")(function* (input) {
      yield* address(input);
      yield* sql`
        UPDATE automation_hooks SET token = ${yield* newToken} WHERE automation_id = ${input.id}
      `.pipe(Effect.mapError(writeFailed), Effect.andThen(refreshLogMask));
      return yield* read(input.id);
    }),

    setKey: Effect.fn("AutomationHooks.setKey")(function* (input) {
      const { published } = yield* automations.findPublished(input);
      if (input.key !== null && isWebhookKeyTooShort(input.key)) {
        return yield* new AutomationGraphError({
          problems: [
            {
              code: "shortKey",
              step: "trigger",
              detail: "key",
              message: `The secret key is too short: it needs at least ${WEBHOOK_KEY_MIN_LENGTH} characters, not counting "whsec_". Make a longer one in the service that calls.`,
            },
          ],
        });
      }
      if (
        input.key === null &&
        published?.trigger?.type === "webhook" &&
        published.trigger.verifySignature === true
      ) {
        return yield* new AutomationGraphError({
          problems: [
            {
              code: "missingKey",
              step: "trigger",
              detail: "key",
              message:
                "The automation checks the signature of calls with this key. Turn that off and apply the change before taking the key away.",
            },
          ],
        });
      }
      yield* ensure(input.id);
      // Together: once the key is replaced, nothing here can tell it from other text.
      yield* Effect.gen(function* () {
        const [row] = yield* sql<{ readonly key: string | null }>`
          SELECT signing_key AS "key" FROM automation_hooks WHERE automation_id = ${input.id}
        `;
        const old = row?.key ?? null;
        if (old !== null && old !== input.key) {
          const last = shown.get(input.id);
          if (last !== undefined) {
            const json = yield* withoutKey(last.json, old);
            if (shown.get(input.id) === last) shown.set(input.id, { ...last, json });
          }
          yield* runs.forgetKey(input.id, old);
        }
        yield* sql`
          UPDATE automation_hooks SET signing_key = ${input.key} WHERE automation_id = ${input.id}
        `;
      }).pipe(
        sql.withTransaction,
        Effect.catchTags({ SqlError: (cause) => Effect.fail(writeFailed(cause)) }),
        Effect.andThen(refreshLogMask),
      );
      return yield* read(input.id);
    }),

    setInternet: Effect.fn("AutomationHooks.setInternet")(function* (input) {
      yield* address(input);
      yield* Effect.gen(function* () {
        // Closed whatever starts it, and whether that can be read or not.
        const trigger = input.isOpen ? yield* triggerOf(input.id) : null;
        // Its owner would agree to unsigned calls before anything takes them.
        if (input.isOpen && trigger?.type !== "webhook") {
          return yield* new AutomationInternetError({ problem: "startsOnNoCall" });
        }
        const isSigned = trigger?.type === "webhook" && trigger.verifySignature === true;
        const allowsUnsigned = input.isOpen && !isSigned;
        if (allowsUnsigned && input.allowsUnsigned !== true) {
          return yield* new AutomationInternetError({ problem: "needsSignature" });
        }
        yield* sql`
          UPDATE automation_hooks
          SET is_public = ${input.isOpen ? 1 : 0}, allows_unsigned = ${allowsUnsigned ? 1 : 0}
          WHERE automation_id = ${input.id}
        `;
      }).pipe(
        sql.withTransaction,
        Effect.catchTags({ SqlError: (cause) => Effect.fail(writeFailed(cause)) }),
      );
      yield* internetTouched;
      return yield* read(input.id);
    }),

    internet: Effect.gen(function* () {
      const rows = yield* sql<{ readonly id: AutomationId; readonly allowsUnsigned: number }>`
        SELECT automation_id AS "id", allows_unsigned AS "allowsUnsigned"
        FROM automation_hooks WHERE is_public = 1
      `.pipe(Effect.mapError(readFailed));
      const open = rows.map((row) => ({ id: row.id, allowsUnsigned: row.allowsUnsigned === 1 }));
      if (open.length === 0) return { open, takesCalls: false };
      const taking = new Set((yield* automations.watching(["webhook"])).map(({ id }) => id));
      return {
        open,
        takesCalls: (yield* isOn) && open.some(({ id }) => taking.has(id) || waiting.has(id)),
      };
    }).pipe(Effect.withSpan("AutomationHooks.internet")),

    takesFromInternet: Effect.fn("AutomationHooks.takesFromInternet")(function* (hookId) {
      const [row] = yield* sql<{ readonly id: AutomationId }>`
        SELECT automation_id AS "id" FROM automation_hooks
        WHERE hook_id = ${hookId} AND is_public = 1
      `.pipe(Effect.mapError(readFailed));
      if (row === undefined || !(yield* isOn)) return false;
      return waiting.has(row.id) || AutomationRuns.takesCalls(yield* automations.newest(row.id));
    }),

    closeCopied: Effect.fn("AutomationHooks.closeCopied")(function* (strangers, unagreed) {
      const unsigned = yield* Effect.filter(unagreed, (id) =>
        triggerOf(id).pipe(
          Effect.map((trigger) => trigger?.type !== "webhook" || trigger.verifySignature !== true),
          // Nobody can say that its calls are signed.
          Effect.orElseSucceed(() => true),
        ),
      );
      // Closed first: without its agreement, an address that is left open is not found again.
      yield* runs.closeCopied([...strangers, ...unsigned]);
      if (unagreed.length > 0) {
        yield* sql`
          UPDATE automation_hooks SET allows_unsigned = 0
          WHERE automation_id IN ${sql.in(unagreed)}
        `.pipe(Effect.mapError(writeFailed));
      }
    }),

    internetChanges: Stream.fromPubSub(internetTouches),

    waitForCall: (input) =>
      Stream.unwrap(
        Effect.gen(function* () {
          yield* address(input);
          const heard = yield* Deferred.make<Received>();
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              waiting.set(input.id, (waiting.get(input.id) ?? new Set()).add(heard));
            }).pipe(Effect.andThen(internetTouched)),
            () =>
              Effect.sync(() => {
                const screens = waiting.get(input.id);
                screens?.delete(heard);
                if (screens?.size === 0) waiting.delete(input.id);
              }).pipe(Effect.andThen(internetTouched)),
          );
          const until = DateTime.formatIso(DateTime.addDuration(yield* DateTime.now, WAIT_FOR));
          const waits: AutomationCallWait = { kind: "waiting", until };
          return Stream.concat(
            Stream.succeed(waits),
            Stream.fromEffect(
              Deferred.await(heard).pipe(
                Effect.timeoutOption(WAIT_FOR),
                Effect.map(Option.getOrElse((): AutomationCallWait => ({ kind: "ended" }))),
              ),
            ),
          );
        }),
      ),

    keepExample: Effect.fn("AutomationHooks.keepExample")(function* (input) {
      yield* automations.findPublished(input);
      // Read inside: a key replaced at the same time has been withheld from it, or will be.
      yield* Effect.gen(function* () {
        const last = shown.get(input.id);
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        if (last === undefined || last.callId !== input.callId || last.until <= nowMs) {
          return yield* new AutomationRunError({
            problem: "This call is no longer at hand. Wait for another one to keep it.",
          });
        }
        yield* sql`
          UPDATE automation_hooks SET example_json = ${last.json} WHERE automation_id = ${input.id}
        `;
      }).pipe(
        sql.withTransaction,
        Effect.catchTags({ SqlError: (cause) => Effect.fail(writeFailed(cause)) }),
      );
    }),

    // Once known, a call goes to its end though its caller hangs up. Until then it can be cut
    // short, even in a request that is not interrupted: nothing of it is stored.
    deliver: Effect.fn("AutomationHooks.deliver")(function* (request) {
      const known = yield* knownBy(request).pipe(
        Effect.catchCause(notDelivered),
        Effect.interruptible,
      );
      if (typeof known === "string") return known;
      return yield* deliverKnown(known.id, known.key, known.token, request).pipe(
        Effect.flatMap((answer) => unlessDeleted(known.id, answer)),
        Effect.catchTags({ AutomationNotFoundError: () => Effect.succeed("not_found" as const) }),
        Effect.catchCause(notDelivered),
        Effect.uninterruptible,
      );
    }),
  });
});

export const layer = Layer.effect(AutomationHooks, make);
