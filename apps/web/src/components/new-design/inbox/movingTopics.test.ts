import { expect, it } from "vite-plus/test";

import { home, movingThread, question } from "./inboxTestFixtures";
import { movingTopics } from "./movingTopics";

const issue = { tracker: "linear", host: "linear.app", scope: "AT", key: "AT-43", linkedAt: "a" };

it("lists each topic at work once, without those that wait for an answer", () => {
  const annonce = { ...movingThread("thread-annonce", "colette", "Annonce"), issues: [] };
  const first = { ...movingThread("a", "marin", "Bilan"), issues: [issue as never] };
  const second = {
    ...movingThread("b", "marin", "Bilan, suite"),
    issues: [issue as never],
    updatedAt: "2027-01-02T09:00:00.000Z",
  };
  const stopped = { ...movingThread("c", "paul", "Terre"), latestRun: null, runtime: null };
  const helper = movingThread("d", "paul", "Helper");
  const subagent = {
    ...helper,
    source: { ...helper.source, lineage: { relationshipToParent: "subagent" } as never },
  };
  const threads = [annonce, first, second, stopped, subagent];
  expect(
    movingTopics(threads, [{ environmentId: home, item: question }]).map(({ id }) => id),
  ).toEqual(["b"]);
});
