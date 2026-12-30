import type { ProviderApprovalDecision, RuntimeRequestId } from "@yunoo/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const clock = vi.hoisted(() => ({ at: 0 }));
const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => props.children);

vi.mock("react-native", () => ({ View: Box }));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mFallback };
});
vi.mock("../../state/bot-directory", () => ({ useEnvironmentBots: () => [] }));
vi.mock("../chat/ChatSheet", () => ({
  ChatSheet: Box,
  ChatSheetSegments: () => null,
  ChatSheetTitle: () => null,
}));
vi.mock("../chat/chatContext", () => ({
  useCloseChatSheet: () => (then?: () => void) => then?.(),
}));
vi.mock("../NdText", () => ({ NdText: Box }));
vi.mock("../useLargeText", () => ({ useLargeText: () => false }));
vi.mock("./AnswerButton", () => {
  const Button = (props: {
    readonly title?: string;
    readonly label?: string;
    readonly disabled?: boolean;
    readonly onPress: () => void;
  }) => (
    <button type="button" disabled={props.disabled} onClick={props.onPress}>
      {props.title ?? props.label}
    </button>
  );
  return { AnswerButton: Button, QuietButton: Button, AnswerNote: Box, OfflineNote: () => null };
});
vi.mock("./answerGuard", async (original) => {
  const actual = await original<typeof import("./answerGuard")>();
  return { ...actual, makeAnswerGuard: () => actual.makeAnswerGuard(() => clock.at) };
});

import type { ApprovalRequest } from "./approvalRequest";
import { ApprovalAnswers } from "./ApprovalAnswers";

let root: Root;
let container: HTMLDivElement;
let answers: ProviderApprovalDecision[];
let taken: boolean;
const readOn = vi.fn();

const request: ApprovalRequest = {
  approval: {
    requestId: "request" as RuntimeRequestId,
    requestKind: "command",
    createdAt: "2026-12-30T10:00:00.000Z",
    detail: "npm run glaze",
    responseCapability: "live",
  },
  environmentId: "environment" as ApprovalRequest["environmentId"],
  botId: null,
  subAgent: null,
  folder: "/workshop",
  machine: "Kiln",
  projectRules: null,
  blocked: null,
  respond: async (_id, decision) => {
    answers.push(decision);
    return taken;
  },
};
const show = (read: boolean, more: Partial<ApprovalRequest> = {}) =>
  act(async () =>
    root.render(
      <ApprovalAnswers
        request={{ ...request, ...more }}
        read={read}
        onReadOn={readOn}
        onStop={() => {}}
      />,
    ),
  );
const button = (title: string) =>
  [...container.querySelectorAll("button")].find((each) => each.textContent === title);
const press = (title: string) => act(async () => button(title)!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
  answers = [];
  taken = true;
  clock.at = 0;
  readOn.mockClear();
});
afterEach(() => act(async () => root.unmount()));

it("lets a request be refused at any time, and allowed only once it was read", async () => {
  await show(false);
  expect(button("Allow")).toBeUndefined();
  expect(button("Allow for longer")!.disabled).toBe(true);
  await press("Read on");
  expect(readOn).toHaveBeenCalledOnce();
  clock.at = 1_000;
  await press("Refuse");
  expect(answers).toEqual(["decline"]);
});

it("does not take the press that was reading on, nor a second one right after, for a yes", async () => {
  await show(false);
  clock.at = 5_000;
  await press("Read on");
  await show(true);
  clock.at = 5_100;
  await press("Allow");
  clock.at = 5_400;
  await press("Allow");
  expect(answers).toEqual([]);
  clock.at = 6_000;
  await press("Allow");
  expect(answers).toEqual(["accept"]);
});

it("answers once, and can be answered again only when the answer did not leave", async () => {
  await show(true);
  clock.at = 1_000;
  await press("Allow");
  expect(button("Allow")!.disabled).toBe(true);
  expect(button("Refuse")!.disabled).toBe(true);

  await act(async () => root.unmount());
  root = createRoot(container);
  taken = false;
  await show(true);
  clock.at = 2_000;
  await press("Allow");
  expect(container.textContent).toContain("The answer was not sent. Try again.");
  expect(button("Allow")!.disabled).toBe(false);
});

it("takes no answer while the machine is away", async () => {
  await show(true, { blocked: "offline" });
  expect(button("Allow")!.disabled).toBe(true);
  expect(button("Refuse")!.disabled).toBe(true);
});

it("offers nothing but a refusal until the text has arrived, then starts over", async () => {
  const { detail: _detail, ...bare } = request.approval;
  const options = [
    { decision: "accept" as const, label: "Yes" },
    { decision: "acceptForSession" as const, label: "Yes, all session" },
    { decision: "decline" as const, label: "No" },
  ];
  const projectRules = { rules: ["Bash(npm run glaze)"], file: "settings.json" };
  await show(true, { approval: { ...bare, options, detailPending: true }, projectRules });
  expect([...container.querySelectorAll("button")].map((each) => each.textContent)).toEqual([
    "Refuse",
  ]);

  clock.at = 5_000;
  await show(true, { approval: { ...request.approval, options }, projectRules });
  clock.at = 5_200;
  await press("Allow");
  expect(answers).toEqual([]);
  clock.at = 6_000;
  await press("Allow");
  expect(answers).toEqual(["accept"]);
});

it("does not take a press for a text that has just changed", async () => {
  await show(true);
  clock.at = 5_000;
  await show(true, { approval: { ...request.approval, detail: "rm -rf kiln" } });
  clock.at = 5_100;
  await press("Allow");
  expect(answers).toEqual([]);
});
