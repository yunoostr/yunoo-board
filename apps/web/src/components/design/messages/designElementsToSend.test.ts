import {
  type DesignElement,
  DesignElementId,
  EnvironmentId,
  ProjectId,
  type ServerConfig,
  ThreadId,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { designElementContextReference } from "~/lib/composerContextRecords";
import { formatInlineContextReference } from "~/lib/composerContextReferences";

import { designElementRecord } from "@yunoo/client-runtime/state/design-comments";
import { type DesignElementsReader, designElementsToSend } from "./designElementsToSend";

const environmentId = EnvironmentId.make("here");
const design = { type: "project", projectId: ProjectId.make("shop") } as const;
const element: DesignElement = {
  id: DesignElementId.make("home"),
  parentId: DesignElementId.make("page"),
  order: "a0",
  type: "frame",
  version: 2,
  props: { name: "Home" },
};
const record = designElementRecord({ environmentId, design, element });
const text = `${formatInlineContextReference(designElementContextReference(record))} is too dark`;

const serverWith = (designEnabled: boolean) =>
  ({
    environment: { capabilities: { design: true } },
    settings: { designEnabled },
  }) as Pick<ServerConfig, "environment" | "settings">;
const reader: DesignElementsReader = {
  environmentId,
  design,
  isForBot: true,
  serverConfig: serverWith(true),
};
const fileWith =
  (...elements: ReadonlyArray<DesignElement>) =>
  () => ({
    format: 1,
    revision: 9,
    elements: new Map(elements.map((each) => [each.id as string, each])),
    batches: [],
  });
const send = (given: Partial<DesignElementsReader>, read = fileWith(element)) =>
  designElementsToSend(text, [record], { ...reader, ...given }, read);

describe("the elements of a message that is sent", () => {
  it("stay the subject of a comment, in a message taken back from the queue", () => {
    const commented = { ...record, commentId: "one" };
    const sent = designElementsToSend(text, [commented], reader, fileWith(element));
    expect(sent).toEqual({ type: "ready", records: [commented] });
  });

  it("go with the version and the name they have now", () => {
    const now = { ...element, version: 7, props: { name: "Welcome" } };
    expect(send({}, fileWith(now))).toEqual({
      type: "ready",
      records: [{ ...record, elementVersion: 7, name: "Welcome", label: "Welcome" }],
    });
  });

  it("go as they were known when this device does not have the file", () => {
    expect(designElementsToSend(text, [record], reader, () => null)).toEqual({
      type: "ready",
      records: [record],
    });
  });

  it("stay behind when the text does not point at them any more", () => {
    expect(designElementsToSend("Hello", [record], reader, fileWith())).toEqual({
      type: "ready",
      records: [],
    });
  });

  it.each([
    ["deleted", {}, fileWith()],
    ["off", { serverConfig: serverWith(false) }, fileWith(element)],
    ["no-bot", { isForBot: false }, fileWith(element)],
    [
      "elsewhere",
      { design: { type: "project", projectId: ProjectId.make("other") } as const },
      fileWith(element),
    ],
    [
      "elsewhere",
      { design: { type: "thread", threadId: ThreadId.make("shop") } as const },
      fileWith(element),
    ],
    ["elsewhere", { environmentId: EnvironmentId.make("there") }, fileWith(element)],
  ])("keep the message back when they are %s", (reason, given, read) => {
    expect(send(given, read)).toMatchObject({ type: "refused", reason });
  });
});
