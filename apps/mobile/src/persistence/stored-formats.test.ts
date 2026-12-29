// @effect-diagnostics nodeBuiltinImport:off - Reads the baselines committed next to this test.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { ConnectionCatalogDocument, PendingThreadTriage } from "@yunoo/client-runtime/platform";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as SchemaRepresentation from "effect/SchemaRepresentation";
import { vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, Alert: { alert: vi.fn() } }));
vi.mock("expo-file-system", () => ({ Directory: vi.fn(), File: vi.fn(), Paths: {} }));
vi.mock("expo-file-system/legacy", () => ({}));
vi.mock("expo-secure-store", () => ({}));

import { IncomingShareDraftSchema } from "../features/sharing/incoming-share-model";
import { QueuedThreadMessageSchema } from "../state/thread-outbox-model";
import { PersistedComposerDraftsSchema } from "../state/use-composer-drafts";
import { UnreadConnections } from "../connection/catalog-recovery";

// An update can be taken back, so an older app then reads what a newer one saved on the phone.
// Each file is the shape one version read, numbered from the oldest, and is never edited: a new
// shape adds the next number (docs/operations/03_release.md#data-on-the-phone).
const directory = NodePath.join(import.meta.dirname, "stored-formats");
const update = process.env.UPDATE_STORED_FORMATS === "1";

const JsonSchemaFile = Schema.fromJsonString(
  Schema.Struct({
    dialect: Schema.Literal("draft-2020-12"),
    schema: Schema.Record(Schema.String, Schema.Json),
    definitions: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Json)),
  }),
);
const decodeJsonSchemaFile = Schema.decodeUnknownSync(JsonSchemaFile);
const readBaseline = (file: string) =>
  decodeJsonSchemaFile(NodeFS.readFileSync(NodePath.join(directory, file), "utf8"));

const baselines = (name: string) =>
  NodeFS.readdirSync(directory)
    .filter((file) => file.startsWith(`${name}.`))
    .toSorted((a, b) => Number(a.split(".")[1]) - Number(b.split(".")[1]));

function describeFormat<A, I>(name: string, schema: Schema.Codec<A, I>) {
  const json = Schema.fromJsonString(schema);
  const current = JSON.stringify(Schema.toJsonSchemaDocument(schema));

  describe(name, () => {
    it("has its current shape saved as the newest file", () => {
      const files = baselines(name);
      const newest = files.at(-1);
      const saved = newest === undefined ? "" : JSON.stringify(readBaseline(newest));
      if (update && saved !== current) {
        NodeFS.writeFileSync(
          NodePath.join(directory, `${name}.${files.length + 1}.json`),
          `${current}\n`,
        );
        return;
      }
      expect(
        saved,
        `${name} changed. If older apps can still read it (only new optional fields), run this test with UPDATE_STORED_FORMATS=1 and commit the new file.`,
      ).toBe(current);
    });

    it.effect("is read by every version before it", () =>
      Effect.gen(function* () {
        const samples = yield* Arbitrary.sampleEffect(Arbitrary.schema(schema), {
          count: 200,
          seed: name,
        });
        // JSON turns Infinity into null, which no version writes nor reads.
        const written = samples
          .map((sample) => Schema.encodeSync(json)(sample))
          .filter((text) => Exit.isSuccess(Schema.decodeExit(json)(text)));
        expect(written.length).toBeGreaterThan(100);
        for (const file of baselines(name)) {
          const older = SchemaRepresentation.fromJsonSchemaDocument(
            readBaseline(file),
          ) as Schema.Codec<Schema.Json, Schema.Json>;
          const read = Schema.decodeExit(Schema.fromJsonString(older));
          const refused = written.map((text) => read(text)).find(Exit.isFailure);
          expect(refused && String(refused.cause), `${file} cannot read what this app saves`).toBe(
            undefined,
          );
        }
      }),
    );
  });
}

describeFormat("connections", ConnectionCatalogDocument);
describeFormat("unread-connections", UnreadConnections);
describeFormat("composer-drafts", PersistedComposerDraftsSchema);
describeFormat("queued-message", QueuedThreadMessageSchema);
describeFormat("incoming-share", IncomingShareDraftSchema);
describeFormat("offline-triage", PendingThreadTriage);
