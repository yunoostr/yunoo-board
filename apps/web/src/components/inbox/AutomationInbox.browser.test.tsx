import {
  AutomationId,
  type AutomationInboxItem,
  type Bot,
  type EnvironmentId,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { AutomationInboxDetail, AutomationInboxRow } from "./AutomationInbox";

vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  // Kiki lives on this machine, Hugo on the Mac it is linked to.
  useBotsOf: (environmentId) => ({
    environmentId,
    loaded: true,
    bots:
      environmentId === null
        ? []
        : [
            {
              id: environmentId === "mac" ? "hugo" : "kiki",
              name: environmentId === "mac" ? "Hugo" : "Kiki",
              picture: { kind: "yunoo", color: "#8b5cf6", accessory: "glasses" },
            } as Bot,
          ],
  }),
}));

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

const Row = (props: { readonly item: AutomationInboxItem }) => (
  <ul>
    <AutomationInboxRow
      entry={{ environmentId, item: props.item }}
      done={false}
      showEnvironment={false}
      selected={false}
      onOpen={() => {}}
    />
  </ul>
);
const Detail = (props: { readonly item: AutomationInboxItem }) => (
  <AutomationInboxDetail
    entry={{ environmentId, item: props.item }}
    showEnvironment={false}
    closed={false}
    onSent={() => {}}
  />
);

it("says which bot waits, here or on a linked machine, and the automation once it is deleted", async () => {
  await using screen = await render(<Row item={approval({ bot: { id: "kiki" } })} />);
  await expect.element(screen.getByText("Kiki waits for your approval to go on.")).toBeVisible();
  await screen.rerender(<Row item={approval({ bot: { id: "hugo", environment: "mac" } })} />);
  await expect.element(screen.getByText("Hugo waits for your approval to go on.")).toBeVisible();
  await screen.rerender(<Row item={approval({ bot: { id: "gone" } })} />);
  await expect
    .element(screen.getByText("The automation waits for your approval to go on."))
    .toBeVisible();
  await screen.rerender(<Detail item={approval({ bot: { id: "kiki" } })} />);
  await expect.element(screen.getByText("Kiki", { exact: true })).toBeVisible();
});

it("titles an approval with the first line of its question, and explains it with the rest", async () => {
  const item = approval({ question: "Fermer VEL-55 ?\n\nLes deux décrivent le même bug." });
  await using screen = await render(<Row item={item} />);
  await expect.element(screen.getByText("Fermer VEL-55 ?", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Les deux décrivent le même bug.")).not.toBeInTheDocument();
  await screen.rerender(<Detail item={item} />);
  await expect.element(screen.getByRole("heading", { name: "Fermer VEL-55 ?" })).toBeVisible();
  await expect.element(screen.getByText("Les deux décrivent le même bug.")).toBeVisible();
});

it("lists the issues an approval changes, and holds nothing unknown for sure", async () => {
  const issues = [
    {
      tracker: "linear",
      name: "VEL-55",
      title: "Calendrier décalé sur iOS",
      url: "https://linear.app/a/issue/VEL-55",
      changes: [{ action: "setState", value: "Done" }, { action: "comment" }],
    },
    {
      tracker: "github",
      name: "#41",
      title: "Le calendrier saute un jour",
      url: "https://github.com/a/b/issues/41",
      changes: [{ action: "comment", unsure: true as const }],
    },
  ];
  await using screen = await render(<Detail item={approval({ issues, mayChangeMore: true })} />);
  const rows = screen.getByRole("list", { name: "Issues this changes" }).getByRole("listitem");
  await expect
    .element(rows.nth(0))
    .toHaveTextContent("VEL-55Calendrier décalé sur iOSmoves to Done and gets a comment");
  await expect
    .element(rows.nth(1))
    .toHaveTextContent("#41Le calendrier saute un jourmay get a comment");
  await expect
    .element(screen.getByText("More changes to issues may follow, depending on what comes next."))
    .toBeVisible();
  // Refused, it changed none of them.
  await screen.rerender(
    <Detail item={approval({ issues, outcome: "refused", doneAt: "2026-12-23T11:00:00.000Z" })} />,
  );
  await expect.element(rows).not.toBeInTheDocument();
});

it("says which bot or workflow may run after an approval, with no issue to list", async () => {
  await using screen = await render(
    <Detail
      item={approval({
        botsAfter: [{ id: "hugo", environment: "mac" }, { id: "gone" }],
        workflowsAfter: ["deploy"],
      })}
    />,
  );
  const hugo = screen.getByText("After that, Hugo may get to work and change other things.");
  await expect.element(hugo).toBeVisible();
  await expect
    .element(screen.getByText("After that, a bot may get to work and change other things."))
    .toBeVisible();
  await expect
    .element(screen.getByText("After that, the workflow deploy may run and change other things."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("list", { name: "Issues this changes" }))
    .not.toBeInTheDocument();
  await screen.rerender(
    <Detail
      item={approval({
        botsAfter: [{ id: "hugo", environment: "mac" }],
        outcome: "refused",
        doneAt: "2026-12-23T11:00:00.000Z",
      })}
    />,
  );
  await expect.element(hugo).not.toBeInTheDocument();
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
