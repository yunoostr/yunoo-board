import {
  BotId,
  type BotMessage,
  BotMessageId,
  BotSilentTaskError,
  IsoDateTime,
  ThreadId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { OpenBotRequest } from "./botRequestAtoms.ts";
import {
  botReplyCount,
  botRequestFace,
  botRequestText,
  botSilenceText,
  botWaitInOrder,
  botWaitLayout,
  botWaitLine,
  botWaitTitle,
  makePressGuard,
  otherBotsLabel,
  silentTaskFailure,
} from "./botWait.ts";

const AT = Schema.decodeSync(IsoDateTime)("2026-12-29T09:00:00.000Z");
const idOf = (name: string) => BotId.make(name.toLowerCase().replaceAll("é", "e"));
const bots = ["Félix", "Nour", "Marin", "Alma", "Tao"].map((name) => ({ id: idOf(name), name }));

const mail = (from: string, to: string, body: string): BotMessage => ({
  id: BotMessageId.make(`${from}-${to}`),
  type: "question",
  fromBotId: idOf(from),
  fromThreadId: ThreadId.make(from),
  toBotId: idOf(to),
  toThreadId: ThreadId.make(to),
  subject: `The job of ${to}`,
  body,
  links: {},
  inReplyTo: null,
  exchangeId: BotMessageId.make("exchange"),
  createdAt: AT,
  status: "delivered",
});
const asked = (name: string, extra: Partial<OpenBotRequest> = {}): OpenBotRequest => ({
  message: mail("Léa", name, "Please."),
  reply: null,
  outcome: "waiting",
  task: { kind: "working" },
  needsYou: null,
  askedAt: null,
  questionId: null,
  silentSince: null,
  ...extra,
});
const answered = (name: string, body = "Done.") =>
  asked(name, { outcome: "answered", reply: mail(name, "Léa", body), task: null });
const blocked = (name: string, askedAt: number) =>
  asked(name, { task: { kind: "input" }, needsYou: `${name}:1`, askedAt });
const silent = (name: string) => asked(name, { silentSince: AT });
const names = (requests: ReadonlyArray<OpenBotRequest>) =>
  requests.map(({ message }) => bots.find(({ id }) => id === message.toBotId)?.name).join(" ");
const title = (...requests: ReadonlyArray<OpenBotRequest>) => botWaitTitle(requests, bots, "en");

describe("the order of the rows", () => {
  it("puts who needs the person first, the one that asked first on top", () => {
    const requests = [asked("Félix"), silent("Alma"), blocked("Nour", 20), blocked("Marin", 10)];
    expect(names(botWaitInOrder(requests))).toBe("Marin Nour Félix Alma");
  });

  it("moves the others only when some would be out of sight", () => {
    const few = [answered("Félix"), asked("Nour"), silent("Marin")];
    expect(names(botWaitInOrder(few))).toBe("Félix Nour Marin");
    expect(names(botWaitInOrder([...few, answered("Alma"), asked("Tao")]))).toBe(
      "Marin Nour Tao Félix Alma",
    );
  });
});

describe("what the panel says", () => {
  it("names who needs the person, then who went quiet, then who is waited for", () => {
    expect(title(asked("Félix"), silent("Nour"), blocked("Marin", 1))).toBe("Marin needs you");
    expect(title(blocked("Félix", 1), blocked("Marin", 2))).toBe("Félix and Marin need you");
    expect(title(asked("Félix"), silent("Nour"))).toBe("Nour stopped responding");
    expect(title(asked("Félix"), asked("Nour"))).toBe("I'm waiting for Félix and Nour");
    expect(title(answered("Félix"), asked("Nour"))).toBe("I'm still waiting for Nour");
    expect(title(...bots.slice(0, 4).map(({ name }) => asked(name)))).toBe(
      "I'm waiting for 4 bots",
    );
  });

  it("counts the replies, and gives way to who needs the person", () => {
    const line = (...requests: ReadonlyArray<OpenBotRequest>) =>
      botWaitLine(requests, title(...requests));
    expect(line(asked("Félix"), asked("Nour"))).toEqual({
      text: "2 replies expected",
      count: null,
      urgent: false,
    });
    expect(line(answered("Félix"), asked("Nour")).text).toBe("1 of 2 replies");
    expect(line(answered("Félix"), silent("Nour"))).toEqual({
      text: "Nour stopped responding",
      count: "1 of 2 replies",
      urgent: true,
    });
    // The server's notice that a task ended without a word is no reply.
    expect(botReplyCount([asked("Félix", { outcome: "unanswered", task: null })])).toBeNull();
  });

  it("says what is behind the line of the other bots", () => {
    expect(otherBotsLabel([asked("Félix")])).toBe("1 more reply expected");
    expect(otherBotsLabel([answered("Félix"), answered("Nour")])).toBe("2 other bots replied");
    expect(otherBotsLabel([answered("Félix"), asked("Nour")])).toBe("2 other requests");
  });

  it("says on each row what its bot does, or did", () => {
    const text = (request: OpenBotRequest, latest?: { role: string; text: string }) =>
      botRequestText(request, latest);
    expect(text(answered("Félix", "**A3** fits.\n\nMore."))).toBe("A3 fits.");
    const byPerson = answered("Félix", "A3 fits.");
    expect(text({ ...byPerson, reply: { ...byPerson.reply!, fromOwner: true } })).toBe(
      "You answered: A3 fits.",
    );
    expect(text(answered("Félix", ""))).toBe("Replied");
    expect(text(asked("Félix"))).toBe("The job of Félix");
    expect(text(asked("Félix"), { role: "assistant", text: "I measure the wall." })).toBe(
      "I measure the wall.",
    );
    expect(text(asked("Félix"), { role: "user", text: "Please." })).toBe("The job of Félix");
    expect(text(asked("Félix", { task: { kind: "queued" } }))).toBe(
      "Starts soon: The job of Félix",
    );
    expect(text(asked("Félix", { task: { kind: "approval" } }))).toBe("Waits for your approval");
    expect(text(asked("Félix", { task: { kind: "stopped", at: AT } }))).toBe(
      "Stopped before replying",
    );
  });

  it("never counts less silence than what makes a bot silent, whatever the phone's clock says", () => {
    const minutes = (count: number) => botSilenceText(AT, Date.parse(AT) + count * 60_000);
    expect(minutes(12)).toBe("No news for 12 min");
    expect(minutes(-30)).toBe("No news for 10 min");
  });

  it("gives each bot the face of what it does", () => {
    expect(botRequestFace(asked("Félix"))).toBe("working");
    expect(botRequestFace(asked("Félix", { task: { kind: "queued" } }))).toBe("idle");
    expect(botRequestFace(blocked("Félix", 1))).toBe("waiting");
    expect(botRequestFace(silent("Félix"))).toBe("error");
    expect(botRequestFace(answered("Félix"))).toBe("done");
    expect(botRequestFace(asked("Félix", { outcome: "unanswered", task: null }))).toBe("error");
  });

  it("does not call it a failure when the bot answered or gave news meanwhile", () => {
    const refusal = (reason: BotSilentTaskError["reason"]) =>
      silentTaskFailure(
        AsyncResult.failure(Cause.fail(new BotSilentTaskError({ reason, message: "refused" }))),
        "relaunch",
        "Félix",
      );
    expect(refusal("answered")).toEqual({ type: "info", title: "Félix no longer has to reply" });
    expect(refusal("not-silent")).toEqual({ type: "info", title: "Félix has given news since" });
    const lost = AsyncResult.failure(Cause.fail(new Error("Not connected")));
    expect(silentTaskFailure(lost, "relaunch", "Félix")).toMatchObject({
      type: "error",
      title: "Félix was not relaunched",
    });
    expect(silentTaskFailure(lost, "continue-without", "Félix").title).toBe("Nothing was sent");
  });
});

describe("makePressGuard", () => {
  afterEach(() => vi.restoreAllMocks());

  it("takes one press of a pair, and none for what has just moved", () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const guard = makePressGuard();
    const before = botWaitLayout(true, [blocked("Marin", 1), asked("Félix")]);
    guard.show(before);
    expect(guard.claim()).toBe(false);
    now = 500;
    expect([guard.claim(), guard.claim()]).toEqual([true, false]);
    now = 1_000;
    // Drawn again as it was: nothing moved under the finger.
    guard.show(botWaitLayout(true, [blocked("Marin", 1), asked("Félix")]));
    expect(guard.claim()).toBe(true);
    now = 2_000;
    guard.show(botWaitLayout(true, [asked("Marin"), blocked("Félix", 1)]));
    expect(guard.claim()).toBe(false);
  });
});
