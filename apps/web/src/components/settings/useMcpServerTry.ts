import type { EnvironmentId, McpServerTryInput, McpServerTryResult } from "@yunoo/contracts";
import { part, plural, useGT, useLocale, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useServerConfigs } from "../../state/entities";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

export type McpServerTry =
  | { readonly phase: "idle" }
  | { readonly phase: "trying" }
  | { readonly phase: "done"; readonly result: McpServerTryResult }
  /** The environment refused to try, or didn't answer. */
  | { readonly phase: "refused"; readonly message: string };

const IDLE: McpServerTry = { phase: "idle" };

/** Whether the environment tries a server, and keeps one for some bots. Older ones do neither. */
export function useMcpServerAccessKnown(environmentId: EnvironmentId | null): boolean {
  const configs = useServerConfigs();
  const config = environmentId === null ? undefined : configs.get(environmentId);
  return config?.environment.capabilities.mcpServerAccess === true;
}

/**
 * Tries a server without saving it. A try stops with the screen that asked for it, and what the
 * environment started for it stops too.
 */
export function useMcpServerTry(environmentId: EnvironmentId) {
  const m = useMessages();
  const send = useAtomCommand(serverEnvironment.tryMcpServer, { reportFailure: false });
  const [state, setState] = useState<McpServerTry>(IDLE);
  const running = useRef<AbortController | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a closed window or page must stop the command its try started
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
    },
    [],
  );
  const reset = () => {
    running.current?.abort();
    running.current = null;
    setState(IDLE);
  };
  const run = async (input: McpServerTryInput): Promise<void> => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setState({ phase: "trying" });
    const result = await send({ environmentId, input }, { signal: controller.signal });
    if (running.current !== controller) return;
    running.current = null;
    setState(
      result._tag === "Success"
        ? { phase: "done", result: result.value }
        : { phase: "refused", message: formatEnvironmentQueryError(result.cause, m) },
    );
  };
  return { state, run, reset };
}

/** Whether a try shows the server works, a sign-in left to do included. */
export const mcpServerAnswered = (state: McpServerTry) =>
  state.phase === "done" && state.result.outcome !== "failed";

/** How a try ended, in one sentence. */
export function useMcpServerTryText() {
  const gt = useGT();
  const locale = useLocale();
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
