import type { ServerState } from "@yunoo/client-runtime/atelier/servers";
import {
  type AtomCommandResult,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { McpServerAccessError, type McpServerTryResult } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { part, plural, useGT } from "gt-react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";

const isAccessError = Schema.is(McpServerAccessError);

/** How a server is, in two words. */
export function useServerStateText() {
  const gt = useGT();
  return (state: ServerState): string => {
    switch (state) {
      case "off":
        return gt({ context: "MCP server status" })`Turned off`;
      case "command":
        return gt({ context: "a server that is a command" })`Runs on the computer`;
      case "checking":
        return gt({ context: "a server" })`Checking…`;
      case "unchecked":
        return gt({ context: "a server" })`Not checked`;
      case "unreachable":
        return gt({ context: "a server" })`Does not answer`;
      case "sign-in":
        return gt({ context: "a server" })`Sign-in needed`;
      case "ready":
        return gt({ context: "a server" })`Answers`;
    }
  };
}

/** The same in a sentence, with what it means for the bots. */
export function useServerNote() {
  const gt = useGT();
  return (state: ServerState, isSignedIn: boolean): string => {
    switch (state) {
      case "off":
        return gt`It is turned off in the settings: no bot can use it.`;
      case "command":
        return gt`Each agent starts this command when it needs it.`;
      case "checking":
        return gt({ context: "a server" })`Checking…`;
      case "unchecked":
        return gt`Yunoo did not check whether it answers.`;
      case "unreachable":
        return gt`Nothing answers at its address: until then, no bot can use it.`;
      case "sign-in":
        return gt`It asks for a sign-in: until then, no bot can use it. Sign in from a computer.`;
      case "ready":
        return isSignedIn ? gt`Yunoo is signed in to it.` : gt`It answers.`;
    }
  };
}

/** Why who gets a server could not be saved. */
export function useServerAccessProblem() {
  const gt = useGT();
  return <A, E>(result: Extract<AtomCommandResult<A, E>, { readonly _tag: "Failure" }>): string => {
    const failure = squashAtomCommandFailure(result);
    switch (isAccessError(failure) ? failure.reason : null) {
      case "server-gone":
        return gt`This server was removed.`;
      case "changed":
        return gt`Someone changed this choice meanwhile. Look at it again before you change it.`;
      case "bot-gone":
        return gt`A bot was removed or made again meanwhile. Look at the list again before you change it.`;
      case "unavailable":
        return gt`Your bots could not be read. Nothing was changed.`;
      case null:
        return isAtomCommandOutcomeUnknown(result)
          ? gt`The connection was cut: check who has this server.`
          : gt`Could not save. Nothing was changed.`;
    }
  };
}

/** How a try ended, in one sentence. */
export function useServerTryText() {
  const gt = useGT();
  const locale = useFormattingLocale();
  return (result: McpServerTryResult, kind: "stdio" | "http"): string => {
    if (result.outcome === "answered") {
      const { tools } = result;
      return gt`${plural(
        { count: tools },
        {
          one: part`It answers, with ${{ count: tools }} tool`,
          other: part`It answers, with ${{ count: tools }} tools`,
        },
      )}`;
    }
    if (result.outcome === "sign-in") return gt`It answers, and asks you to sign in.`;
    switch (result.reason) {
      case "key-missing":
        return gt`It asks for a key.`;
      case "key-refused":
        return gt`It refuses this key.`;
      case "not-a-server":
        return kind === "http"
          ? gt`Something answers at this address, but not an MCP server.`
          : gt`The command runs, but does not answer like an MCP server.`;
      case "unreachable":
        return gt`Nothing answers at this address.`;
      case "timed-out":
        return gt`It did not answer in time.`;
      case "command-not-found":
        return gt`This command was not found on the computer.`;
      case "command-stopped":
        return gt`The command stopped before it answered.`;
      case "variable-missing": {
        const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(
          result.variables ?? [],
        );
        return gt`Not set on the computer: ${{ names }}.`;
      }
      case "hidden-value":
        return gt`What was saved changed meanwhile. Open it again.`;
    }
  };
}
