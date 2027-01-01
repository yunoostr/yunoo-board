// @effect-diagnostics nodeBuiltinImport:off -- one running digest per kind of read.
import * as NodeCrypto from "node:crypto";

import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { buildLongThread, longThreadId, readLongThread } from "./testkit/longThread.ts";

const layerTest = ProjectionStore.layer.pipe(
  Layer.provide(PlatformCrypto.layerDigest),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

/**
 * What the server answered before the reads of a long thread went through their own indexes, one
 * digest per kind of read. A faster read must not move a row. When the answer itself changes on
 * purpose, run this test and copy the digests it prints.
 */
const ANSWERS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  working: {
    "page from a kept cursor": "d95a3094a506a02b",
    "thread:long open false": "720b377e377cbbff",
    "thread:long open false older pages": "22cf9eb98b07e51b",
    "thread:long open true": "720b377e377cbbff",
    "thread:long open true conversation only": "cb2c30a0fa3fccbc",
    "thread:long open true folded work": "fedb5b9429ae0e35",
    "thread:long open true jump": "58fefd807b294b2d",
    "thread:long open true older pages": "7df2d2da5ed39225",
    "thread:long open turn": "720b377e377cbbff",
    "thread:long open turn conversation only": "cb2c30a0fa3fccbc",
    "thread:long open turn folded work": "2726e20c3c713c29",
    "thread:long open turn jump": "2e73d581259d970a",
    "thread:long open turn older pages": "3ba4ea80ee458e1c",
    "thread:long-fork open false": "60e7f440f7ffb9b1",
    "thread:long-fork open false older pages": "682fb923163e5448",
    "thread:long-fork open true": "9db8cdf130040242",
    "thread:long-fork open true conversation only": "aebe155f42362d84",
    "thread:long-fork open true folded work": "595183c1006166f8",
    "thread:long-fork open true jump": "413da7a13ff75bb1",
    "thread:long-fork open true older pages": "0ac5913a427a8847",
    "thread:long-fork open turn": "eabcf06d7743ab83",
    "thread:long-fork open turn conversation only": "aebe155f42362d84",
    "thread:long-fork open turn folded work": "a3e569831b2838b4",
    "thread:long-fork open turn jump": "df6624897ec98b6b",
    "thread:long-fork open turn older pages": "a57fc4cbf4d2746c",
    "timeline activity": "2ea405944ee0326c",
    "timeline messages": "8b419afe931d54d8",
    "window at a row": "fba8b2ab08a9d991",
    "window at a run": "916b210ed2cef31d",
    "window for an old app": "916b210ed2cef31d",
  },
  idle: {
    "page from a kept cursor": "92529275cb8c73db",
    "thread:long open false": "912081a4d7ee169d",
    "thread:long open false older pages": "89992b722086a136",
    "thread:long open true": "cdba3331b1efba38",
    "thread:long open true conversation only": "f019605a7d92eb47",
    "thread:long open true folded work": "55edac11a5774b4c",
    "thread:long open true jump": "dba8326f6b3cdfac",
    "thread:long open true older pages": "fc276c333f79fd2f",
    "thread:long open turn": "093b4e32a991a498",
    "thread:long open turn conversation only": "f019605a7d92eb47",
    "thread:long open turn folded work": "907693e9c5faafd2",
    "thread:long open turn jump": "bcb6253698aa6bb6",
    "thread:long open turn older pages": "908dc056ca97c795",
    "thread:long-fork open false": "86d147293ac42c45",
    "thread:long-fork open false older pages": "f3804b7058080291",
    "thread:long-fork open true": "dc3cb2126354e48a",
    "thread:long-fork open true conversation only": "e775b94184861aa3",
    "thread:long-fork open true folded work": "44e5ce100b6863e1",
    "thread:long-fork open true jump": "a63031bcb3dc34c7",
    "thread:long-fork open true older pages": "94e115c7bdd161e4",
    "thread:long-fork open turn": "f1d758cabfc52c1f",
    "thread:long-fork open turn conversation only": "e775b94184861aa3",
    "thread:long-fork open turn folded work": "2070481795f08450",
    "thread:long-fork open turn jump": "a905e654c4389828",
    "thread:long-fork open turn older pages": "156e72018bcae11e",
    "timeline activity": "c9c3587e2a212a26",
    "timeline messages": "0b4b845a80d86b2a",
    "window at a row": "d172b2206087c0b8",
    "window at a run": "472a41d9f4485097",
    "window for an old app": "472a41d9f4485097",
  },
};

const digestAnswers = (cycles: number, idle: boolean, leastRows: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* buildLongThread({
      cycles,
      toolsPerRun: 14,
      toolsPerLongRun: 161,
      outputBytes: 200,
      idle,
    });
    const [size] = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ${longThreadId}`;
    assert.isAtLeast(size?.count ?? 0, leastRows);

    const hashes = new Map<string, NodeCrypto.Hash>();
    yield* readLongThread({
      cycles,
      record: (scenario, response) => {
        const hash = hashes.get(scenario) ?? NodeCrypto.createHash("sha256");
        hashes.set(scenario, hash.update(JSON.stringify(response)));
      },
    });
    return Object.fromEntries(
      [...hashes].map(([scenario, hash]) => [scenario, hash.digest("hex").slice(0, 16)]),
    );
  }).pipe(Effect.provide(layerTest));

it.live("answers every read of a 20,000-row thread as it did before its indexes", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* digestAnswers(30, false, 20_000), ANSWERS.working);
  }),
);

it.live("answers every read of an idle thread as it did before its indexes", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* digestAnswers(10, true, 5_000), ANSWERS.idle);
  }),
);
