import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { splitReplyDeliverables } from "@yunoo/client-runtime/reply-deliverables";
import type { ReplyFileLocation } from "@yunoo/client-runtime/state/reply-files";
import { AssetWorkspaceAssetNotFoundError, EnvironmentId, ThreadId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { ReplyDeliverables } from "./ReplyDeliverables";
import { collectThreadFindRanges } from "./threadFindHighlights";

const THREAD = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));
const CWD = "/work/app";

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

it.each<[string, AsyncResult.AsyncResult<ReplyFileLocation, string>]>([
  ["a folder or a file found elsewhere", AsyncResult.success({ kind: "link" })],
  ["a failed search", AsyncResult.failure(Cause.fail("disconnected"))],
])("lets thread find light up a row that stays a link: %s", async (_name, location) => {
  state.written = Atom.make(
    AsyncResult.failure(
      Cause.fail(
        new AssetWorkspaceAssetNotFoundError({
          resource: { _tag: "workspace-file", threadId: THREAD.threadId, path: `${CWD}/out/cr.md` },
        }),
      ),
    ),
  );
  state.location = Atom.make(location);
  const { deliverables } = splitReplyDeliverables(
    "Done.\n\n[to read before Monday](out/cr.md)",
    CWD,
  );
  await using screen = await render(
    <div data-timeline-row-id="row">
      <ReplyDeliverables threadRef={THREAD} cwd={CWD} deliverables={deliverables} />
    </div>,
  );

  await expect.element(screen.getByRole("link")).toBeInTheDocument();
  for (const query of ["before Monday", "cr.md"]) {
    expect(
      collectThreadFindRanges(screen.container, query).map((match) => match.range.toString()),
    ).toEqual([query]);
  }
});
