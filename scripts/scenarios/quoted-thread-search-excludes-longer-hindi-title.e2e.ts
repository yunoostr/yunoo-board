import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { YUNOO_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./yunoo.ts";

test(
  "Quoted thread search excludes title words with a following Hindi vowel sign",
  WEB,
  async ({ yunoo, app, screen }) => {
    const project = await yunoo.project("demo");
    await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(YUNOO_HOME, app.baseUrl);
        yield* client.subscribeServerConfig({}).pipe(
          Stream.filter((event) => {
            const providers =
              event.type === "snapshot"
                ? event.config.providers
                : event.type === "providerStatuses"
                  ? event.payload.providers
                  : [];
            return providers.some(
              (provider) =>
                provider.instanceId === "devReplay" &&
                provider.models?.some((model) => model.slug === "multi-turn"),
            );
          }),
          Stream.runHead,
        );
      }).pipe(Effect.scoped, Effect.timeout("30 seconds")),
    );

    const longer = "Open किताबें";
    await yunoo.thread({ project, title: longer, messages: ["Start"] });
    const thread = await yunoo.thread({ project, title: "Open किताब", messages: ["Start"] });
    await yunoo.open(thread);

    await screen.getByRole("combobox", "Search threads").fill('"open किताब"');
    const results = screen.getByRole("listbox", "Thread search results");
    await results.getByText("Open किताब", { exact: true }).waitFor();
    await app.screenshot("quoted-hindi-title-results");
    await expect(results.getByText(longer, { exact: true })).toHaveCount(0);
  },
);
