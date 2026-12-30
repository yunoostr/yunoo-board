import {
  type AccessDraft,
  accessOf,
  type AtelierServer,
} from "@yunoo/client-runtime/atelier/servers";
import type { EnvironmentId, McpServerAccess } from "@yunoo/contracts";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useServerAccessProblem } from "./serverTexts";

type Access = McpServerAccess | undefined;

/** Who gets a server, and changing it. Refused when it is no longer what the person sees. */
export function useServerAccess(environmentId: EnvironmentId, server: AtelierServer) {
  const problemOf = useServerAccessProblem();
  const setAccess = useAtomCommand(serverEnvironment.setMcpServerAccess, { reportFailure: false });
  const saved = server.config.access;
  // What was just saved, until the machine's settings move: dropped for good then, as they can come
  // back to the value they had. `turn` tells one stay on a value from the next.
  const [answer, setAnswer] = useState<{
    readonly to: Access;
    readonly turn: number;
    readonly given: { readonly access: Access } | null;
  }>({ to: saved, turn: 0, given: null });
  if (answer.to !== saved) setAnswer({ to: saved, turn: answer.turn + 1, given: null });
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const access = answer.to === saved && answer.given !== null ? answer.given.access : saved;
  const save = async (draft: AccessDraft) => {
    const { turn } = answer;
    setIsSaving(true);
    setProblem(null);
    const next = accessOf(draft);
    const result = await setAccess({
      environmentId,
      input: { server: server.name, access: next, seen: access ?? null },
    });
    setIsSaving(false);
    if (result._tag === "Success") {
      setAnswer((now) =>
        now.turn === turn ? { ...now, given: { access: next ?? undefined } } : now,
      );
    } else {
      setProblem(problemOf(result));
    }
  };
  return { access, isSaving, problem, save: (draft: AccessDraft) => void save(draft) };
}
