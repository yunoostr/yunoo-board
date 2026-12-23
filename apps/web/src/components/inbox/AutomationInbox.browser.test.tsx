import { AutomationId, type AutomationInboxItem, type EnvironmentId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { AutomationInboxDetail, AutomationInboxRow } from "./AutomationInbox";

const environmentId = "env" as EnvironmentId;
const approval = (extra: Partial<AutomationInboxItem> = {}): AutomationInboxItem =>
  ({
    id: "run-1:ok",
    automationId: AutomationId.make("auto-1"),
    automationName: "Doublons d'issues",
    runId: "run-1",
    step: "ok",
    createdAt: "2026-12-23T10:00:00.000Z",
    doneAt: null,
    kind: "approval",
    question: "Fermer VEL-55, doublon de VEL-41 ?",
    approveLabel: "Fermer VEL-55",
    refuseLabel: "Garder les deux",
    deadline: null,
    outcome: null,
    ...extra,
  }) as AutomationInboxItem;

it("lists an approval with its automation and says it waits", async () => {
  await using screen = await render(
    <ul>
      <AutomationInboxRow
        entry={{ environmentId, item: approval() }}
        done={false}
        showEnvironment={false}
        selected={false}
        onOpen={() => {}}
      />
    </ul>,
  );
  await expect.element(screen.getByText("Doublons d'issues")).toBeVisible();
  await expect.element(screen.getByText("Fermer VEL-55, doublon de VEL-41 ?")).toBeVisible();
  await expect
    .element(screen.getByText("The automation waits for your approval to go on."))
    .toBeVisible();
});

it("offers the approval's own two choices, or plain ones when it names none", async () => {
  await using named = await render(
    <AutomationInboxDetail
      entry={{ environmentId, item: approval() }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
  );
  await expect.element(named.getByRole("button", { name: "Fermer VEL-55" })).toBeVisible();
  await expect.element(named.getByRole("button", { name: "Garder les deux" })).toBeVisible();
});

it("shows the commit an approval lets merge, and no later one", async () => {
  await using screen = await render(
    <AutomationInboxDetail
      entry={{
        environmentId,
        item: approval({
          merges: [
            {
              url: "https://github.com/acme/web/pull/7",
              name: "acme/web#7",
              headSha: "aaaaaaa1111111",
            },
          ],
        }),
      }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
  );
  await expect
    .element(screen.getByText("Merges acme/web#7 at commit aaaaaaa, and no later one."))
    .toBeVisible();
});

it("says how an approval ended, without its choices", async () => {
  await using screen = await render(
    <AutomationInboxDetail
      entry={{
        environmentId,
        item: approval({
          approveLabel: "",
          refuseLabel: "",
          outcome: "cancelled",
          doneAt: "2026-12-23T11:00:00.000Z",
        }),
      }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
  );
  await expect.element(screen.getByText("The run ended before anyone answered.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Approve" })).not.toBeInTheDocument();
});
