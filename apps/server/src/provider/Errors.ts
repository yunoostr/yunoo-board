import { missingWorkspaceMessage } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

export class ProviderInstanceNotFoundError extends Schema.TaggedError<ProviderInstanceNotFoundError>()(
  "ProviderInstanceNotFoundError",
  {
    instanceId: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `No provider instance bound to id '${this.instanceId}'`;
  }
}

export { ProviderDriverError } from "@yunoo/provider-core/server/errors";

/** A protected bot that won't start until its owner does something: `code` says which to clients. */
export class ProviderBotRefusedError extends Schema.TaggedError<ProviderBotRefusedError>()(
  "ProviderBotRefusedError",
  {
    threadId: Schema.String,
    reason: Schema.String,
    code: Schema.String,
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export class ProviderWorkspaceMissingError extends Schema.TaggedError<ProviderWorkspaceMissingError>()(
  "ProviderWorkspaceMissingError",
  {
    threadId: Schema.String,
    cwd: Schema.String,
  },
) {
  override get message(): string {
    return missingWorkspaceMessage(this.cwd);
  }
}
