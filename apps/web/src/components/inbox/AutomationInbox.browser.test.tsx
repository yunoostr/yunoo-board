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

const failure = (
  trouble: string,
  automations: ReadonlyArray<string>,
): Extract<AutomationInboxItem, { kind: "failure" }> => ({
  id: "watch:linear:acme",
  automationId: AutomationId.make("auto-1"),
  automationName: automations[0] ?? "",
  runId: "watch:linear:acme",
  step: "watch",
  createdAt: "2026-12-23T10:00:00.000Z",
  doneAt: null,
  kind: "failure",
  service: "linear",
  trouble,
  items: "issues",
  projects: ["atelier-velo"],
  automations,
});

it("names every automation a disconnected account holds, and offers to reconnect it", async () => {
  await using screen = await render(
    <AutomationInboxDetail
      entry={{ environmentId, item: failure("disconnected", ["Triage", "Doublons"]) }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
  );
  await expect
    .element(screen.getByRole("heading", { name: "Linear is disconnected" }))
    .toBeVisible();
  await expect
    .element(
      screen.getByText(
        "“Triage” and “Doublons” can no longer see the issues in atelier-velo. They start again by themselves once Linear is connected again.",
      ),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Reconnect Linear" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Put away" })).toBeVisible();
});

it("says a service that asks to wait is tried again, with nothing to reconnect", async () => {
  await using screen = await render(
    <AutomationInboxDetail
      entry={{ environmentId, item: failure("waiting", ["Tri des issues en triage"]) }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
    { locale: "fr" },
  );
  await expect
    .element(screen.getByRole("heading", { name: "Linear demande d'attendre" }))
    .toBeVisible();
  await expect
    .element(
      screen.getByText(
        "« Tri des issues en triage » ne peut pas voir les tickets dans atelier-velo pour l'instant. Yunoo réessaie tout seul.",
      ),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Ranger" })).toBeVisible();
  expect(screen.container.querySelectorAll("button")).toHaveLength(1);
});

it("offers to edit an automation whose state is gone", async () => {
  await using screen = await render(
    <AutomationInboxDetail
      entry={{ environmentId, item: { ...failure("missingState", ["Tri"]), gone: "Triage" } }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
  );
  await expect
    .element(
      screen.getByRole("heading", { name: "The state “Triage” no longer exists in atelier-velo" }),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Edit the automation" })).toBeVisible();
});

it("says which issue started a message, on its line and with a link once open", async () => {
  const message = {
    ...approval(),
    kind: "message",
    text: "Essai reçu",
    about: { name: "YB-498", url: "https://linear.app/t/issue/YB-498" },
  } as AutomationInboxItem;
  await using row = await render(
    <ul>
      <AutomationInboxRow
        entry={{ environmentId, item: message }}
        done={false}
        showEnvironment={false}
        selected={false}
        onOpen={() => {}}
      />
    </ul>,
  );
  await expect.element(row.getByText("Doublons d'issues · YB-498")).toBeVisible();
  await using open = await render(
    <AutomationInboxDetail
      entry={{ environmentId, item: message }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
  );
  await expect
    .element(open.getByRole("link", { name: "Started by YB-498" }))
    .toHaveAttribute("href", "https://linear.app/t/issue/YB-498");
});
