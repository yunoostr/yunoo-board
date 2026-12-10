import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { YunooProjectFile, YUNOO_PROJECT_FILE_SCHEMA_URL } from "@yunoo/contracts";

import { fromLenientJson } from "./schemaJson.ts";

export const YunooProjectFileFromJson = fromLenientJson(YunooProjectFile);

const decodeYunooProjectFile = Schema.decodeExit(YunooProjectFileFromJson);

export function parseYunooProjectFile(contents: string): YunooProjectFile | null {
  const decoded = decodeYunooProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildYunooProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(YunooProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: YUNOO_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
