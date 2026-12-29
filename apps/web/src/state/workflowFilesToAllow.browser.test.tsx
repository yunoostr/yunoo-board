import { RegistryContext } from "@effect/atom-react";
import {
  AuthFilesystemReadScope,
  type AuthSessionState,
  EnvironmentId,
  type ServerConfig,
  type WorkflowFilesReview,
} from "@yunoo/contracts";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import { render } from "../../test/render";
import { useWorkflowFilesToAllow } from "./codeWorkflows";
import { environmentPresentations, environmentSummaries } from "./presentation";
import { environmentQueryDataAtom } from "./query";
import { serverEnvironment } from "./server";
import { environmentSession } from "./session";

const LAPTOP = EnvironmentId.make("laptop");
const review: WorkflowFilesReview = {
  isAllowed: false,
  offBy: null,
  directory: "/workflows",
  directoryLinksTo: null,
  single: false,
  files: [{ name: "a.ts", linksTo: null, source: "", isCut: false }],
  unfinishedRuns: 0,
  digest: "d",
};
const none = { ...review, files: [] };

function Probe() {
  return <p>{useWorkflowFilesToAllow().join(", ") || "none"}</p>;
}

it.each<[string, WorkflowFilesReview | null, boolean, string]>([
  ["a file", review, true, "laptop"],
  ["a run left unfinished", { ...none, unfinishedRuns: 1 }, true, "laptop"],
  ["a folder it could not read", { ...none, digest: null }, true, "laptop"],
  ["no file and no run", none, true, "none"],
  ["what the organization keeps off", { ...review, offBy: "Acme" }, true, "none"],
  ["a file this connection cannot allow", review, false, "none"],
  ["nothing read yet", null, true, "none"],
])("knows whether stopped files wait for a person: %s", async (_name, read, mayRead, said) => {
  const config = {
    settings: { workflowsEnabled: false },
    environment: { capabilities: { workflowFilesConsent: true } },
  } as ServerConfig;
  const session = {
    authenticated: true,
    scopes: mayRead ? [AuthFilesystemReadScope] : [],
  } as Partial<AuthSessionState> as AuthSessionState;
  const registry = AtomRegistry.make({
    initialValues: [
      [environmentSummaries.connectedEnvironmentIdsAtom, [LAPTOP]],
      [environmentPresentations.serverConfigsAtom, new Map([[LAPTOP, config]])],
      [environmentSession.sessionStateAtom(LAPTOP), AsyncResult.success(session)],
      [
        environmentQueryDataAtom(
          serverEnvironment.workflowFilesReview({ environmentId: LAPTOP, input: {} }),
        ),
        read,
      ],
    ],
  });
  await using screen = await render(
    <RegistryContext value={registry}>
      <Probe />
    </RegistryContext>,
  );
  expect(screen.container.textContent).toBe(said);
});
