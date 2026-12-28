import { AutomationLossError } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { NO_LOSS, onceAgreed, publishLossText } from "./automationLoss.ts";

describe("publishLossText", () => {
  it("says nothing when nothing is given up", () => {
    expect(publishLossText(NO_LOSS)).toBeNull();
  });

  it("counts what waits, and tells of the address and of what nobody read", () => {
    expect(publishLossText({ ...NO_LOSS, starts: 1 })).toBe(
      "1 start is waiting: it will be dropped and will never go.",
    );
    expect(publishLossText({ starts: 3, deletesAddress: true, isMoreUnread: true })).toBe(
      "Its address will be deleted: calls to it will no longer start this task. 3 starts are waiting: they will be dropped and will never go. What came in and was not read yet will start nothing.",
    );
  });
});

describe("onceAgreed", () => {
  const losing = (starts: number) => ({ ...NO_LOSS, starts });
  /** A server where more came at each answer: `waiting` starts, one after the other. */
  const sending = (waiting: Array<number>, answers: Array<boolean>) => {
    const asked: Array<string> = [];
    const agreed: Array<number | undefined> = [];
    const done = onceAgreed({
      costs: publishLossText(losing(waiting[0] ?? 0)),
      agreed: losing(waiting[0] ?? 0),
      ask: async (costs) => {
        asked.push(costs);
        return answers.shift() ?? false;
      },
      send: async (given) => {
        agreed.push(given?.starts);
        const now = waiting.length > 1 ? waiting.splice(0, 1)[0] : waiting[0];
        const next = waiting[0] ?? 0;
        return next > (now ?? 0)
          ? AsyncResult.failure(Cause.fail(new AutomationLossError({ loss: losing(next) })))
          : AsyncResult.success("published");
      },
    });
    return { asked, agreed, done };
  };

  it("sends at once what gives up nothing", async () => {
    const { agreed, asked, done } = sending([0], []);
    expect(await done).toMatchObject({ _tag: "Success" });
    expect({ asked, agreed }).toEqual({ asked: [], agreed: [0] });
  });

  it("asks again with the new number as long as more came, until it is agreed to or not", async () => {
    const agreedTo = sending([1, 2, 5], [true, true, true]);
    expect(await agreedTo.done).toMatchObject({ _tag: "Success" });
    expect(agreedTo.agreed).toEqual([1, 2, 5]);
    expect(agreedTo.asked[2]).toContain("5 starts are waiting");
    const refused = sending([1, 2], [true, false]);
    expect(await refused.done).toBeNull();
    expect(refused.agreed).toEqual([1]);
  });

  it("gives any other failure as it is, without asking", async () => {
    const failure = AsyncResult.failure<string, Error>(Cause.fail(new Error("cut")));
    const ask = vi.fn(async () => true);
    const send = async () => failure;
    expect(await onceAgreed({ costs: null, agreed: NO_LOSS, ask, send })).toBe(failure);
    expect(ask).not.toHaveBeenCalled();
  });
});
