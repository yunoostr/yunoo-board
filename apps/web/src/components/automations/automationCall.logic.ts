import {
  AutomationCall,
  type AutomationId,
  type AutomationInternet,
  type AutomationInternetDoor,
  type AutomationTrigger,
  type ServerConfig,
} from "@yunoo/contracts";
import { isLocalLoopbackHost } from "@yunoo/shared/hostClassification";
import type { ConnectionTarget } from "@yunoo/client-runtime/connection";
import * as Schema from "effect/Schema";

/** What a graph takes as the path of an info: a longer one would refuse the whole draft. */
const KEY_AT_MOST = 100;
const DEEP_AT_MOST = 10;
/** A service can send hundreds of fields; past this, the list helps no one. */
const PATHS_AT_MOST = 200;

const isCall = Schema.is(AutomationCall);
const isObject = Schema.is(Schema.Record(Schema.String, Schema.Json));

/** Where each value of a call is, through its lists as a run reads them; none before a call. */
export const callPaths = (given: Schema.Json | undefined): ReadonlyArray<ReadonlyArray<string>> => {
  if (!isCall(given)) return [];
  const paths = new Map<string, ReadonlyArray<string>>();
  const visit = (value: Schema.Json, path: ReadonlyArray<string>) => {
    if (paths.size >= PATHS_AT_MOST) return;
    if (Array.isArray(value) && value.some((item) => typeof item === "object" && item !== null)) {
      for (const item of value) if (typeof item === "object" && item !== null) visit(item, path);
    } else if (isObject(value)) {
      if (path.length >= DEEP_AT_MOST) return;
      for (const [key, each] of Object.entries(value)) {
        if (key !== "" && key.length <= KEY_AT_MOST) visit(each, [...path, key]);
      }
    } else if (value !== "" || path.length > 1) paths.set(JSON.stringify(path), path);
  };
  visit(given.body, ["body"]);
  visit(given.query, ["query"]);
  return [...paths.values()];
};

/** A field as its service calls it, made readable: `customer.first_name` is "Customer › First name". */
export const callInfoName = (path: ReadonlyArray<string>) =>
  path
    .map((key) => {
      const words = key
        .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2")
        .replace(/[_-]+/g, " ")
        .trim();
      return words === "" ? key : words.charAt(0).toLocaleUpperCase() + words.slice(1);
    })
    .join(" › ");

/**
 * The address as the screen shows it: enough to tell it from another, never the whole secret. It
 * is not in the page either, where a tool that reads the page would find it.
 */
export const shownAddress = (address: string) => {
  const { origin } = new URL(address);
  return `${origin}/…${address.slice(-4)}`;
};

/**
 * Whether the server promises that only its own computer can call: it listens there alone, and
 * neither the network nor this connection takes calls to it from elsewhere. Anything unknown is no
 * promise.
 */
export const onlyItsComputerCalls = (props: {
  readonly baseUrl: string | null;
  readonly target: ConnectionTarget["_tag"] | undefined;
  readonly config: Pick<ServerConfig, "auth" | "directEndpoints"> | null;
}) =>
  props.baseUrl !== null &&
  isLocalLoopbackHost(new URL(props.baseUrl).hostname) &&
  props.target !== undefined &&
  props.target !== "SshConnectionTarget" &&
  (props.config?.auth.policy === "loopback-browser" ||
    props.config?.auth.policy === "desktop-managed-local") &&
  props.config.directEndpoints?.length === 0;

/** What a screen knows of who may call an address: what the server said last, and any doubt. */
export interface AddressKnown {
  /** Undefined from a server that cannot open one. */
  readonly internet: AutomationInternet | undefined;
  /** The last list of open addresses taken in. */
  readonly list: AutomationInternetDoor | null;
  /** `lost` with the connection, or `unanswered` by the last opening, closing or reading. */
  readonly doubt: "lost" | "unanswered" | null;
}

type AddressNews =
  | { readonly kind: "listed"; readonly door: AutomationInternetDoor | null }
  | {
      readonly kind: "answered";
      readonly internet: AutomationInternet | undefined;
      /** The list known when this was asked. */
      readonly since: AutomationInternetDoor | null;
    }
  | { readonly kind: "unanswered" }
  | { readonly kind: "lost" };

/**
 * The one rule for what is said of an address: the last thing the server said stands, until a
 * doubt that only the server lifts. A list that came after a question is newer than its answer.
 */
export const learnAddress = (
  id: AutomationId,
  known: AddressKnown,
  news: AddressNews,
): AddressKnown => {
  switch (news.kind) {
    case "listed": {
      if (news.door?.addresses === undefined || news.door === known.list) return known;
      const open = news.door.addresses.find((each) => each.id === id);
      return {
        internet: { isOpen: open !== undefined, allowsUnsigned: open?.allowsUnsigned === true },
        list: news.door,
        doubt: null,
      };
    }
    case "answered":
      return {
        ...known,
        internet: news.since === known.list ? news.internet : known.internet,
        doubt: null,
      };
    case "unanswered":
      return { ...known, doubt: "unanswered" };
    case "lost":
      return known.doubt === null ? { ...known, doubt: "lost" } : known;
  }
};

/**
 * Where an address stands with the Internet: in doubt, for the owner's devices only, open but
 * reached only once its automation is on, or how far its opening is. `unknown` before the server
 * says. Null from a server that cannot open one.
 */
export const internetStanding = (props: {
  readonly known: AddressKnown;
  /** What the server says of every open address; null while it did not, or no longer does. */
  readonly door: AutomationInternetDoor | null;
  /** Whether a call does something now: it starts the automation, waits, or shows on a screen. */
  readonly takesCalls: boolean;
  /** Whether that call would only show here, on a draft that checks no signature. */
  readonly showsUnsigned: boolean;
}) => {
  const { door, known, takesCalls } = props;
  const { doubt, internet } = known;
  if (internet === undefined) return null;
  if (doubt !== null) return doubt;
  if (!internet.isOpen) return "devices";
  if (!takesCalls) return "off";
  if (props.showsUnsigned && !internet.allowsUnsigned) return "unsigned";
  if (door === null) return "unknown";
  if (door.state === "blocked") return "blocked";
  return door.state === "open" && door.origin !== undefined ? "open" : "opening";
};

/** Whether an address is known to be open: not while that is in doubt. */
export const isKnownOpen = ({ doubt, internet }: AddressKnown) =>
  doubt === null && internet?.isOpen === true;

/** Why the version being applied closes an address open to the Internet, as the server decides. */
export const closesAddress = (
  internet: AutomationInternet | undefined,
  next: AutomationTrigger | null,
): "noCall" | "unsigned" | null => {
  if (internet?.isOpen !== true) return null;
  if (next?.type !== "webhook") return "noCall";
  return next.verifySignature === true || internet.allowsUnsigned ? null : "unsigned";
};
