#!/usr/bin/env node
// An eval script, not server code: it reads and writes files directly.
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { proxyConfig } from "../shared/proxy.ts";
import { cases } from "./cases.ts";
import { type Case, instructions, type Model, play, tools } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", multiple: true },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "2" },
    reasoning: { type: "string", default: "low" },
    baseline: { type: "string" },
  },
});
if (!values.out) throw new Error("Use --out <directory> [--model <id>] [--case <id>].");
const outDirectory = values.out;
const models = values.model ?? ["gpt-6.1-terra", "gpt-6-luna"];
const selected = values.case ? cases.filter((entry) => values.case!.includes(entry.id)) : cases;
const proxy = proxyConfig();

const Row = Schema.Struct({
  model: Schema.String,
  case: Schema.String,
  ask: Schema.String,
  problems: Schema.Array(Schema.String),
  tokens: Schema.Number,
});
type Row = typeof Row.Type;
const encodeRow = Schema.encodeSync(Schema.fromJsonString(Row));
const decodeRow = Schema.decodeUnknownSync(Schema.fromJsonString(Row));
const Item = Schema.Record(Schema.String, Schema.Json);
const decodeResponse = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      output: Schema.Array(Item),
      usage: Schema.Struct({ total_tokens: Schema.Number }),
    }),
  ),
);
const isCall = Schema.is(
  Schema.Struct({
    type: Schema.Literal("function_call"),
    call_id: Schema.String,
    name: Schema.String,
    arguments: Schema.String,
  }),
);
const isMessage = Schema.is(
  Schema.Struct({
    type: Schema.Literal("message"),
    content: Schema.Array(Schema.Struct({ text: Schema.String })),
  }),
);
const decodeArguments = Schema.decodeUnknownSync(Schema.fromJsonString(Item));

const sample = Effect.fn("evaluateAutomationAuthoring.sample")(function* (
  entry: Case,
  model: string,
  ask: string,
) {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.retryTransient({
      retryOn: "errors-and-responses",
      schedule: Schedule.exponential("2 seconds"),
      times: 4,
    }),
  );
  let tokens = 0;
  let waiting: ReadonlyArray<string> = [];
  const input: Array<typeof Item.Type> = [{ role: "user", content: ask }];
  const answers: Model = Effect.fn("evaluateAutomationAuthoring.answers")(function* (results) {
    results.forEach((output, index) =>
      input.push({ type: "function_call_output", call_id: waiting[index]!, output }),
    );
    const response = yield* HttpClientRequest.post(`${proxy.url}/responses`).pipe(
      HttpClientRequest.setHeaders(proxy.headers),
      HttpClientRequest.bodyJson({
        model,
        instructions,
        input,
        tools,
        reasoning: { effort: values.reasoning },
        // Nothing is kept by the API, so what it reasoned is sent back with the rest.
        store: false,
        include: ["reasoning.encrypted_content"],
      }),
      Effect.flatMap(client.execute),
    );
    const body = yield* response.text;
    if (response.status !== 200) {
      return yield* Effect.die(new Error(`Model API ${response.status}: ${body}`));
    }
    const { output, usage } = decodeResponse(body);
    tokens += usage.total_tokens;
    input.push(...output);
    const calls = output.filter(isCall);
    waiting = calls.map((call) => call.call_id);
    return {
      text: output
        .filter(isMessage)
        .flatMap(({ content }) => content.map(({ text }) => text))
        .join("\n"),
      calls: calls.map((call) => ({
        name: call.name,
        arguments: decodeArguments(call.arguments),
      })),
    };
  }, Effect.orDie);
  const problems = yield* play(entry, answers).pipe(
    Effect.catchCause((cause) => Effect.succeed([`The sample did not run: ${String(cause)}`])),
  );
  return { row: { model, case: entry.id, ask, problems, tokens }, input };
});

/** Half or more of a case's samples failing is the case failing. */
const verdict = (rows: ReadonlyArray<Row>, model: string, id: string) => {
  const own = rows.filter((row) => row.model === model && row.case === id);
  const good = own.filter((row) => row.problems.length === 0).length;
  return own.length === 0 ? "" : `${good > own.length / 2 ? "pass" : "FAIL"} ${good}/${own.length}`;
};

// Read before the run: the baseline may be the results file this run overwrites.
const baseline = values.baseline
  ? NodeFS.readFileSync(values.baseline, "utf8")
      .trim()
      .split("\n")
      .map((line) => decodeRow(line))
  : [];
NodeFS.mkdirSync(outDirectory, { recursive: true });
const samples = models.flatMap((model) =>
  selected.flatMap((entry) =>
    Array.from({ length: Number(values.samples) }, () => entry.asks)
      .flat()
      .map((ask) => ({ model, entry, ask })),
  ),
);
const played = await Effect.runPromise(
  Effect.forEach(samples, ({ model, entry, ask }) => sample(entry, model, ask), {
    concurrency: 4,
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);
const rows = played.map(({ row }) => row);
const write = (name: string, text: string) =>
  NodeFS.writeFileSync(NodePath.join(outDirectory, name), text);
write("results.ndjson", rows.map((row) => encodeRow(row) + "\n").join(""));
write("conversations.json", JSON.stringify(played, null, 2));
const summary = [
  "| model | case | verdict | baseline |",
  "|---|---|---|---|",
  ...models.flatMap((model) =>
    selected.map(
      ({ id }) =>
        `| ${model} | ${id} | ${verdict(rows, model, id)} | ${verdict(baseline, model, id)} |`,
    ),
  ),
  "",
  `${rows.reduce((sum, row) => sum + row.tokens, 0)} tokens`,
  "",
  ...rows.flatMap((row) =>
    row.problems.map((problem) => `- ${row.model} ${row.case}, "${row.ask}": ${problem}`),
  ),
  "",
].join("\n");
write("summary.md", summary);
process.stdout.write(summary);
