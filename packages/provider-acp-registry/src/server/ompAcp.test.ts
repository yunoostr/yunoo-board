import type { AcpAdapterV2Flavor } from "@yunoo/provider-acp/server/adapter";
import { describe, expect, it } from "vite-plus/test";

import { extractOmpElicitationForm } from "./ompAcp.ts";

type ElicitationRequest = Parameters<NonNullable<AcpAdapterV2Flavor["extractElicitationForm"]>>[0];

const request = (properties: Record<string, unknown>): ElicitationRequest =>
  ({
    mode: "form",
    sessionId: "session-id",
    message: "Fill in the form",
    requestedSchema: { type: "object", properties },
  }) as ElicitationRequest;

const choices = [
  { const: "red", title: "Red" },
  { const: "blue", title: "Blue" },
];

describe("OMP ask form", () => {
  it("reads the form omp 19.7.0 sends, as recorded in the omp_ask fixture", () => {
    const form = extractOmpElicitationForm(
      request({
        q1: { type: "string", title: "Which color do you prefer?", oneOf: choices },
        q1__other: {
          type: "string",
          title: "Which color do you prefer? — Other",
          description: "Your own answer instead",
        },
      }),
    );

    expect(form?.questions).toEqual([
      {
        id: "q1",
        header: "Question 1",
        question: "Which color do you prefer?",
        options: [
          { label: "Red", value: "red", description: "Red" },
          { label: "Blue", value: "blue", description: "Blue" },
        ],
      },
    ]);
    expect(form?.respond({ q1: "blue" })).toEqual({ action: "accept", content: { q1: "blue" } });
    expect(form?.respond({ q1: "Teal" })).toEqual({
      action: "accept",
      content: { q1__other: "Teal" },
    });
  });

  it("keeps reading the older form whose companion is titled alike", () => {
    const form = extractOmpElicitationForm(
      request({
        q1: {
          type: "string",
          title: "Which tests should run?",
          description: "Tests",
          oneOf: choices,
        },
        q1__other: { type: "string", title: "Other (type your own)" },
      }),
    );

    expect(form?.questions[0]).toMatchObject({
      header: "Tests",
      question: "Which tests should run?",
    });
  });

  it("leaves a companion for another question to the generic form", () => {
    expect(
      extractOmpElicitationForm(
        request({
          q1: { type: "string", title: "Which color do you prefer?", oneOf: choices },
          q1__other: { type: "string", title: "Something else — Other" },
        }),
      ),
    ).toBeUndefined();
  });
});
