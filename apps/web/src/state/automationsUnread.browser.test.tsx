import { RegistryContext } from "@effect/atom-react";
import {
  AutomationId,
  type AutomationListResult,
  EnvironmentId,
  type ServerConfig,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { automationEnvironment, useAutomations } from "./automations";

const LAPTOP = EnvironmentId.make("laptop");
// One machine, connected and with automations on, whatever the connection does meanwhile.
vi.mock(import("./presentation"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const LAPTOP = (await import("@yunoo/contracts")).EnvironmentId.make("laptop");
  const real = await original();
  const config = { settings: { automationsEnabled: true } } as ServerConfig;
  return {
    ...real,
    environmentSummaries: {
      ...real.environmentSummaries,
      connectedEnvironmentIdsAtom: Atom.make([LAPTOP]),
    },
    environmentPresentations: {
      ...real.environmentPresentations,
      serverConfigsAtom: Atom.make(new Map([[LAPTOP, config]])),
    },
  };
});

const listed: AutomationListResult = {
  automations: [
    {
      id: AutomationId.make("a1"),
      name: "Sort",
      enabled: true,
      publishedVersion: 1,
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:00:00.000Z",
    },
  ],
};

function Probe() {
  const { entries, loaded, unread } = useAutomations();
  return <p>{JSON.stringify({ count: entries.length, loaded, unread })}</p>;
}

it.each([
  ["was read", AsyncResult.success(listed), { count: 1, loaded: true, unread: [] }],
  [
    "is being read",
    AsyncResult.initial<AutomationListResult>(true),
    { count: 0, loaded: false, unread: [] },
  ],
  [
    "could not be read",
    AsyncResult.failure<AutomationListResult, never>(Cause.die("blank")),
    { count: 0, loaded: true, unread: [{ environmentId: LAPTOP, isListed: false }] },
  ],
  [
    "could not be read again",
    AsyncResult.failureWithPrevious(Cause.die("blank"), {
      previous: Option.some(AsyncResult.success(listed)),
    }),
    { count: 1, loaded: true, unread: [{ environmentId: LAPTOP, isListed: true }] },
  ],
])("tells a machine with no automation from one whose list %s", async (_name, list, told) => {
  const registry = AtomRegistry.make({
    initialValues: [[automationEnvironment.list({ environmentId: LAPTOP, input: {} }), list]],
  });
  await using screen = await render(
    <RegistryContext value={registry}>
      <Probe />
    </RegistryContext>,
  );
  expect(JSON.parse(screen.container.textContent)).toEqual(told);
});
