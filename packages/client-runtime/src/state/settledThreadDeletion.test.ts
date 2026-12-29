import { EnvironmentId } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import {
  confirmSettledThreadDeletion,
  settledThreadDelayChoices,
  type SettledThreadDeletionQuestion,
} from "./settledThreadDeletion.ts";

const target = (name: string, afterDays: number | null) => ({
  environmentId: EnvironmentId.make(name),
  projectId: null,
  afterDays,
});

it("announces the total of machines that each use their own delay", async () => {
  const asked: SettledThreadDeletionQuestion[] = [];
  const accepted = await confirmSettledThreadDeletion({
    targets: [target("studio", 3), target("laptop", 7), target("server", null)],
    count: async ({ input }) => AsyncResult.success({ count: input.afterDays }),
    confirm: async (question) => {
      asked.push(question);
      return true;
    },
    onUncounted: (message) => expect.unreachable(message),
  });
  expect(accepted).toBe(true);
  expect(asked.map(({ title }) => title)).toEqual(["Delete settled threads automatically?"]);
  expect(asked[0]?.message).toContain("10 threads will be deleted right away.");
});

it("keeps a saved delay visible when it is not one of those offered", () => {
  expect(settledThreadDelayChoices(null)).toEqual([null, 1, 2, 3, 7, 30]);
  expect(settledThreadDelayChoices(14)).toEqual([null, 1, 2, 3, 7, 14, 30]);
});
