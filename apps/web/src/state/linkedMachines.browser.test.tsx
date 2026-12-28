import type { EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { useLinkedMachines } from "./linkedMachines";

const server = vi.hoisted(() => ({
  /** The links as the server lists them; null while nothing was read. */
  links: null as ReadonlyArray<{ readonly environmentId: string; readonly status: string }> | null,
}));
vi.mock(import("./peerLinks"), async (original) => ({
  ...(await original()),
  offersLinkedEnvironmentsAtom: (() => offered) as never,
  useLinkedEnvironments: () => new Map(),
}));
vi.mock(import("./query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: server.links === null ? null : { links: server.links },
    refresh: () => {},
  })) as never,
}));
const offered = Atom.make(true);

const STUDIO = "studio" as EnvironmentId;
function Studio() {
  const machine = useLinkedMachines("mac" as EnvironmentId, [STUDIO]).get(STUDIO);
  return (
    <p>{machine?.isUnlinked === true ? "not linked" : machine?.isOff === true ? "off" : "there"}</p>
  );
}

it.each([
  { links: null, says: "there" },
  { links: [{ environmentId: STUDIO, status: "reachable" }], says: "there" },
  { links: [{ environmentId: STUDIO, status: "unreachable" }], says: "off" },
  { links: [{ environmentId: STUDIO, status: "expired" }], says: "not linked" },
  { links: [{ environmentId: "other", status: "reachable" }], says: "not linked" },
])("says $says for $links", async ({ links, says }) => {
  server.links = links;
  await using screen = await render(<Studio />);
  await expect.element(screen.getByText(says, { exact: true })).toBeVisible();
});
