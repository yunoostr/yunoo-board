import { BearerConnectionTarget, PrimaryConnectionTarget } from "@yunoo/client-runtime/connection";
import type { EnvironmentConnectionSummary } from "@yunoo/client-runtime/state/presentation";
import { EMPTY_SHELL_STATE } from "@yunoo/client-runtime/state/shell";
import { EnvironmentId } from "@yunoo/contracts";
import * as Option from "effect/Option";
import { AtomRegistry } from "effect/reactivity";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const local = vi.hoisted(() => ({ disabled: false }));
vi.mock(import("../localEnvironment"), async (original) => ({
  ...(await original()),
  isLocalEnvironmentDisabled: () => local.disabled,
}));

import { environmentCatalog } from "../connection/catalog";
import { emptyShellAtom } from "./emptyShell";
import { environmentSummaries } from "./presentation";
import { allEnvironmentShellsBootstrappedAtom, environmentShell } from "./shell";

const PRIMARY = EnvironmentId.make("primary-id");
const LAPTOP = EnvironmentId.make("laptop");

beforeEach(() => {
  local.disabled = false;
});

/** `answered`: the machine sent its projects, none. */
const read = (
  machines: ReadonlyArray<{
    id: EnvironmentId;
    answered: boolean;
    isExpectedOffline?: boolean;
  }>,
  settled = true,
) => {
  const registry = AtomRegistry.make({
    initialValues: [
      [
        environmentCatalog.catalogValueAtom,
        {
          isReady: true,
          entries: new Map(
            machines.map(({ id }) => [
              id,
              {
                target:
                  id === PRIMARY
                    ? new PrimaryConnectionTarget({
                        environmentId: id,
                        label: id,
                        httpBaseUrl: "https://primary.example.test",
                        wsBaseUrl: "wss://primary.example.test",
                      })
                    : new BearerConnectionTarget({
                        environmentId: id,
                        connectionId: id,
                        label: id,
                      }),
                profile: Option.none(),
                enabled: true,
              },
            ]),
          ),
        },
      ],
      [
        environmentSummaries.environmentsAtom,
        machines.map(({ id, isExpectedOffline }): EnvironmentConnectionSummary => ({
          environmentId: id,
          environmentLabel: id,
          displayUrl: "",
          isEnabled: true,
          isPinned: false,
          connectionState: "connecting",
          connectionError: null,
          connectionErrorTraceId: null,
          isExpectedOffline: isExpectedOffline === true,
        })),
      ],
      [allEnvironmentShellsBootstrappedAtom, settled],
      ...machines.map(
        ({ id, answered }) =>
          [
            environmentShell.stateValueAtom(id),
            {
              ...EMPTY_SHELL_STATE,
              snapshot: answered
                ? Option.some({
                    schemaVersion: 1,
                    snapshotSequence: 1,
                    projects: [],
                    threads: [],
                    archivedThreads: [],
                  })
                : Option.none(),
            },
          ] as const,
      ),
    ],
  });
  const shell = registry.get(emptyShellAtom);
  registry.dispose();
  return shell;
};

it("has nobody to wait for when no machine is registered and the app has no server of its own", () => {
  local.disabled = true;
  expect(read([])).toEqual({ status: "none", answered: false, missing: [] });
});

it("still waits for the app's own server before it is found", () => {
  const missing = [{ key: "primary", label: null }];
  expect(read([])).toEqual({ status: "loading", answered: false, missing });
  // A linked machine did answer: it is wrong to say that no server does.
  expect(read([{ id: LAPTOP, answered: true }])).toEqual({
    status: "loading",
    answered: true,
    missing,
  });
});

it("names the app's own server when it is away and a linked machine has no project", () => {
  expect(
    read([
      { id: PRIMARY, answered: false },
      { id: LAPTOP, answered: true },
    ]),
  ).toEqual({
    status: "silent",
    answered: true,
    missing: [{ key: PRIMARY, label: PRIMARY }],
  });
});

it("says there is no project once every machine answered, and does not wait for a laptop", () => {
  const none = { status: "none", answered: true, missing: [] };
  expect(read([{ id: PRIMARY, answered: true }])).toEqual(none);
  expect(
    read([
      { id: PRIMARY, answered: true },
      { id: LAPTOP, answered: false, isExpectedOffline: true },
    ]),
  ).toEqual(none);
});

it("says that nobody answers when nobody does", () => {
  expect(read([{ id: PRIMARY, answered: false }])).toMatchObject({
    status: "silent",
    answered: false,
  });
  expect(read([{ id: PRIMARY, answered: false }], false)).toMatchObject({ status: "loading" });
});
