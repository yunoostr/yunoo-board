import { AuthOrchestrationReadScope, EnvironmentHttpApi } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { isReaderSession } from "../auth/readerAccess.ts";
import { annotateEnvironmentRequest, requireEnvironmentScope } from "../auth/http.ts";
import * as PullRequestService from "./PullRequestService.ts";
import { requireProjectPullRequest } from "./readerPullRequests.ts";

// Large patches benefit from HTTP compression and flow control.
export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "pullRequests",
  Effect.fnUntraced(function* (handlers) {
    const pullRequests = yield* PullRequestService.PullRequestService;
    return handlers.handle(
      "diff",
      Effect.fn("environment.pullRequests.diff")(function* (args) {
        yield* annotateEnvironmentRequest(args.endpoint.name);
        const session = yield* requireEnvironmentScope(AuthOrchestrationReadScope);
        if (isReaderSession(session.scopes)) {
          yield* requireProjectPullRequest(pullRequests, args.payload);
        }
        return yield* pullRequests.diff(args.payload);
      }),
    );
  }),
);
