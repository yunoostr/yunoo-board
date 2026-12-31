import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { splitReplyDeliverables } from "@yunoo/client-runtime/reply-deliverables";
import type { ReplyFileLocation } from "@yunoo/client-runtime/state/reply-files";
import {
  type AssetAccessError,
  type AssetCreateUrlResult,
  AssetWorkspaceAssetNotFoundError,
  AssetWorkspacePathValidationError,
  EnvironmentId,
  ThreadId,
} from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { act, render } from "../../../test/render";
import { ReplyDeliverables } from "./ReplyDeliverables";
import { collectThreadFindRanges } from "./threadFindHighlights";

const THREAD = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));
const CWD = "/work/app";
const LABEL = "The minutes, to read before Monday";
const resource = {
  _tag: "workspace-file",
  threadId: THREAD.threadId,
  path: `${CWD}/out/cr.md`,
} as const;

type Written = AsyncResult.AsyncResult<AssetCreateUrlResult, AssetAccessError>;
type Location = AsyncResult.AsyncResult<ReplyFileLocation, string>;

const state = vi.hoisted(() => ({ written: null as unknown, location: null as unknown }));
vi.mock(import("~/state/filesystem"), async (importOriginal) => ({
  ...(await importOriginal()),
  useFilesystemReadAccess: (() => ({ canReadFiles: true, isPending: false, error: null })) as never,
}));
vi.mock(import("~/state/assets"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    assetEnvironment: { ...original.assetEnvironment, createUrl: () => state.written } as never,
  };
});
vi.mock(import("~/state/replyFiles"), () => ({
  replyFileLocationAtom: (() => state.location) as never,
}));

// What this file describes is the previous design's.
__setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, newDesignEnabled: false });

/** One file row on a phone's width, before the server says anything about the file. */
async function mountRow() {
  const written = Atom.make<Written>(AsyncResult.initial(true));
  const location = Atom.make<Location>(AsyncResult.initial(true));
  state.written = written;
  state.location = location;
  const registry = AtomRegistry.make();
  const { deliverables } = splitReplyDeliverables(`Done.\n\n[${LABEL}](out/cr.md)`, CWD);
  const screen = await render(
    <RegistryContext.Provider value={registry}>
      <div data-timeline-row-id="row" style={{ width: 358 }}>
        <ReplyDeliverables threadRef={THREAD} cwd={CWD} deliverables={deliverables} />
      </div>
    </RegistryContext.Provider>,
  );
  return {
    screen,
    height: () => screen.container.querySelector("li")!.getBoundingClientRect().height,
    answer: (file: Written, search?: Location) =>
      act(() => {
        registry.set(written, file);
        if (search) registry.set(location, search);
      }),
    [Symbol.asyncDispose]: async () => {
      await screen[Symbol.asyncDispose]();
      registry.dispose();
    },
  };
}

const notFound: Written = AsyncResult.failure(
  Cause.fail(new AssetWorkspaceAssetNotFoundError({ resource })),
);
const ready: Written = AsyncResult.success({
  relativeUrl: "/api/assets/token/cr.md",
  expiresAt: 0,
  byteLength: 12,
});
const outside: Written = AsyncResult.failure(
  Cause.fail(new AssetWorkspacePathValidationError({ resource, cause: null })),
);

it.each<[string, number, Written, Location?]>([
  ["ready", 2, ready],
  ["missing", 0, notFound, AsyncResult.success({ kind: "missing" })],
  ["outside the project", 0, outside],
  ["back to its link", 0, notFound, AsyncResult.success({ kind: "link" })],
])("keeps a row's first height once its file is %s", async (_name, buttons, file, search) => {
  await using row = await mountRow();
  const first = row.height();
  // Nothing to press before the server has checked the file.
  expect(row.screen.getByRole("button").elements()).toHaveLength(0);

  await row.answer(file, search);
  expect(row.screen.getByRole("button").elements()).toHaveLength(buttons);
  expect(row.height()).toBe(first);
});

it.each<[string, Location]>([
  ["a folder or a file found elsewhere", AsyncResult.success({ kind: "link" })],
  ["a failed search", AsyncResult.failure(Cause.fail("disconnected"))],
])("lets thread find light up a row that stays a link: %s", async (_name, location) => {
  await using row = await mountRow();
  await row.answer(notFound, location);

  await expect.element(row.screen.getByRole("link")).toBeInTheDocument();
  for (const query of ["before Monday", "cr.md"]) {
    expect(
      collectThreadFindRanges(row.screen.container, query).map((match) => match.range.toString()),
    ).toEqual([query]);
  }
});
