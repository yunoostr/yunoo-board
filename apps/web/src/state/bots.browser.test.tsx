import { EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { botEnvironment, useSkillDrafts } from "./bots";

const granted = vi.hoisted(() => ({ write: false }));
vi.mock(import("./session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (() => granted.write) as never,
}));

function Drafts() {
  const drafts = useSkillDrafts(EnvironmentId.make("read-only"));
  return <p>{drafts.data === null || drafts.data === undefined ? "none" : "some"}</p>;
}

it("asks nothing for the drafts of someone who only reads", async () => {
  const asked = vi.spyOn(botEnvironment, "skillDrafts");
  await render(<Drafts />);
  expect(asked).not.toHaveBeenCalled();
  granted.write = true;
  await render(<Drafts />);
  expect(asked).toHaveBeenCalled();
});
