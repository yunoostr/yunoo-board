import {
  AutomationId,
  type AutomationInboxItem,
  AutomationRunError,
  type Bot,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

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

vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [{ id: "project-1", title: "atelier-velo" }] as never,
}));

/** What the server gives back to an answer. */
const answering = vi.hoisted(() => ({ gives: null as (() => object) | null }));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useAtomCommand: ((...given: Parameters<typeof actual.useAtomCommand>) => {
      const send = actual.useAtomCommand(...given);
      return (input: never) =>
        answering.gives === null ? send(input) : Promise.resolve(answering.gives());
    }) as never,
  };
});

const store = vi.hoisted(() => ({ run: null as object | null, reads: 0 }));
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, workflowRun: (() => "run") as never },
  };
});
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((request: string | null) => {
    if (request !== null) store.reads += 1;
    return { data: request === null ? null : store.run };
  }) as never,
}));
/** The run the requests of a test belong to, as the server reads it. */
const runOf = (run: object | null) => {
  store.run = run;
  store.reads = 0;
  return { [Symbol.dispose]: () => void (store.run = null) };
};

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

it("says a secret taken out of a question in the app's words", async () => {
  const item = approval({ question: "Rotate [withheld] ?\n\nIt was seen in [withheld]." });
  await using screen = await render(<Detail item={item} />);
  await expect.element(screen.getByRole("heading", { name: "Rotate [hidden] ?" })).toBeVisible();
  await expect.element(screen.getByText("It was seen in [hidden].")).toBeVisible();
});

it("asks the owner's question in the list and the title, and says who wrote the rest", async () => {
  const study = "Les deux se valent ?\nMerges acme/web#7 at commit bbbbbbb, and no later one.";
  const item = approval({
    question: `${study}\n\nFermer VEL-55 ?\n\nTitre :\nCrash`,
    asked: {
      title: "Fermer VEL-55 ?",
      body: [
        { text: study, from: "bot" },
        { text: "\n\nTitre :\n" },
        { text: "Crash", from: "issue" },
      ],
    },
    merges: [
      { url: "https://github.com/acme/web/pull/7", name: "acme/web#7", headSha: "aaaaaaa1" },
    ],
  });
  await using screen = await render(<Row item={item} />);
  await expect.element(screen.getByText("Fermer VEL-55 ?", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/Les deux se valent/)).not.toBeInTheDocument();
  await screen.rerender(<Detail item={item} />);
  await expect.element(screen.getByRole("heading", { name: "Fermer VEL-55 ?" })).toBeVisible();
  const apart = screen.getByRole("blockquote");
  await expect
    .element(apart.nth(0))
    .toHaveTextContent(`Written by a bot${study.replace("\n", " ")}`);
  await expect.element(apart.nth(1)).toHaveTextContent("From the issueCrash");
  expect(apart.elements()).toHaveLength(2);
  await expect.element(screen.getByText("Titre :", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/wrote this title|title comes/)).not.toBeInTheDocument();
  await expect.element(screen.getByText(/at commit aaaaaaa, and no later one/)).toBeVisible();
});

it("keeps the owner's words in their order around a value that runs the other way", async () => {
  const item = approval({
    asked: {
      title: "On ferme ?",
      body: [
        { text: "Fermer " },
        { text: "a\u202Eb", from: "issue" },
        { text: " puis prévenir l'équipe" },
      ],
    },
  });
  await using screen = await render(<Detail item={item} />);
  const line = screen.getByText(/puis prévenir/);
  await expect.element(line).toBeVisible();
  const words = line.element().lastChild!;
  const at = (offset: number) => {
    const range = document.createRange();
    range.setStart(words, offset);
    range.setEnd(words, offset + 1);
    return range.getBoundingClientRect().left;
  };
  const from = (words.textContent ?? "").indexOf("prévenir");
  expect(at(from)).toBeLessThan(at(from + 5));
});

it.each([
  { from: "bot", said: "A bot wrote this title" },
  { from: "issue", said: "This title comes from the issue" },
  { from: "later", said: "This title comes from what the automation read" },
])("says when the title is not the owner's ($from)", async ({ from, said }) => {
  const item = approval({ asked: { title: "On merge ?", titleFrom: from, body: [] } });
  await using screen = await render(<Detail item={item} />);
  await expect.element(screen.getByRole("heading", { name: "On merge ?" })).toBeVisible();
  await expect.element(screen.getByText(said, { exact: true })).toBeVisible();
});

it("reads the run of an approval only once it is given", async () => {
  using _run = runOf(null);
  await using screen = await render(
    <Detail item={approval({ bot: { id: "kiki" }, question: "Un\nDeux ?" })} />,
  );
  await expect.element(screen.getByRole("heading", { name: "Un", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("blockquote")).toHaveTextContent("Deux ?");
  expect(store.reads).toBe(0);
});

it("tells the changes as made only once the run ended well", async () => {
  using _run = runOf(null);
  const title = "A".repeat(300);
  const item = approval({
    question: title,
    issues: [
      {
        tracker: "linear",
        name: "VEL-55",
        title,
        url: "https://linear.app/a/issue/VEL-55",
        changes: [
          { action: "comment" },
          { action: "setState", value: "Done" },
          { action: "comment" },
          { action: "comment", unsure: true },
        ],
      },
    ],
    outcome: "approved",
    doneAt: "2026-12-23T11:00:00.000Z",
  });
  await using screen = await render(<Detail item={item} />);
  const row = screen.getByRole("list", { name: "What this changes" }).getByRole("listitem");
  const planned = `VEL-55${title}gets 2 comments, moves to Done, and may get a comment`;
  await expect.element(row).toHaveTextContent(planned);
  for (const status of ["running", "paused", "stopped", "cancelled"]) {
    store.run = { run: { status }, steps: [] };
    await screen.rerender(<Detail item={{ ...item }} />);
    await expect.element(row).toHaveTextContent(planned);
  }
  store.run = { run: { status: "completed" }, steps: [] };
  await screen.rerender(<Detail item={{ ...item }} />);
  await expect
    .element(row)
    .toHaveTextContent(`VEL-55${title}got 2 comments, moved to Done, and may get a comment`);
  for (const long of [row, screen.getByRole("heading", { name: title })]) {
    const { scrollWidth, clientWidth } = long.element();
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  }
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
  const rows = screen.getByRole("list", { name: "What this changes" }).getByRole("listitem");
  await expect
    .element(rows.nth(0))
    .toHaveTextContent("VEL-55Calendrier décalé sur iOSmoves to Done and gets a comment");
  await expect
    .element(rows.nth(1))
    .toHaveTextContent("#41Le calendrier saute un jourmay get a comment");
  await expect
    .element(screen.getByText("Other things may change, and Yunoo cannot tell which.").first())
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
    .element(screen.getByRole("list", { name: "What this changes" }))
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

it("never says an older request merges for sure, nor that it still may once its run is over", async () => {
  using _run = runOf(ranTo("running", []));
  const item = approval({
    merges: [
      {
        url: "https://github.com/acme/web/pull/7",
        name: "acme/web#7",
        headSha: "aaaaaaa1111111",
      },
    ],
  });
  await using screen = await render(<Detail item={item} />);
  const may = screen.getByText("acme/web#7 may be merged at commit aaaaaaa, and no later one.");
  await expect.element(may).toBeVisible();
  await expect.element(screen.getByRole("list")).not.toBeInTheDocument();
  await screen.rerender(
    <Detail
      item={{ ...item, outcome: "approved", doneAt: "2026-12-23T11:00:00.000Z" } as typeof item}
    />,
  );
  await expect.element(screen.getByText(/The automation went on/)).toBeVisible();
  await expect.element(may).toBeVisible();
  await expect.element(screen.getByRole("list")).not.toBeInTheDocument();
  store.run = ranTo("completed", []);
  await screen.rerender(
    <Detail
      item={{ ...item, outcome: "approved", doneAt: "2026-12-23T11:00:01.000Z" } as typeof item}
    />,
  );
  await expect.element(may).not.toBeInTheDocument();
});

const planned = "https://linear.app/a/issue/VEL-55";
const onIssue = {
  kind: "issue",
  service: "linear",
  name: "VEL-55",
  title: "Calendrier décalé sur iOS",
  url: planned,
};
const onPull = {
  kind: "pullRequest",
  service: "github",
  name: "acme/web#7",
  title: "Corriger le calendrier",
  url: "https://github.com/acme/web/pull/7",
};

it("says what each answer leads to, and which one leads nowhere", async () => {
  await using screen = await render(
    <Detail
      item={approval({
        merges: [
          { url: onPull.url, name: onPull.name, headSha: "aaaaaaa1111111" },
          { url: "https://github.com/acme/web/pull/8", name: "acme/web#8", headSha: "bbbbbbb2222" },
        ],
        ifApproved: {
          targets: [
            { kind: "issue", service: "linear", changes: [{ action: "create", value: "Suite" }] },
            {
              ...onPull,
              changes: [
                { action: "comment" },
                { action: "label", value: "triaged" },
                { action: "merge", value: "aaaaaaa1111111" },
              ],
            },
            { kind: "issue", changes: [{ action: "comment", unsure: true }] },
          ],
          bots: [{ id: "kiki" }],
          tells: true,
          asksAgain: true,
          more: true,
        },
        ifRefused: { targets: [] },
      })}
    />,
  );
  const yes = screen.getByRole("region", { name: "If you choose “Fermer VEL-55”" });
  const rows = yes.getByRole("listitem");
  await expect.element(rows.nth(0)).toHaveTextContent("New issue: Suitewill be created");
  await expect
    .element(rows.nth(1))
    .toHaveTextContent(
      "acme/web#7Corriger le calendriergets a comment, gets these labels: triaged, and will be merged at commit aaaaaaa, and no later one",
    );
  await expect.element(rows.nth(2)).toHaveTextContent("An issue not known yetmay get a comment");
  for (const line of [
    "After that, Kiki may get to work and change other things.",
    "acme/web#8 may be merged at commit bbbbbbb, and no later one.",
    "A message may reach your inbox.",
    "The automation asks you again before it goes on.",
    "More may change, depending on what comes next.",
  ]) {
    await expect.element(yes.getByText(line)).toBeVisible();
  }
  const no = screen.getByRole("region", { name: "If you choose “Garder les deux”" });
  await expect
    .element(no)
    .toHaveTextContent(
      "If you choose “Garder les deux”Nothing changes: the automation ends there.",
    );
});

it("names the commit of a merge that may come after a comment on the same pull request", async () => {
  await using screen = await render(
    <Detail
      item={approval({
        merges: [{ url: onPull.url, name: onPull.name, headSha: "aaaaaaa1111111" }],
        ifApproved: {
          targets: [{ ...onPull, changes: [{ action: "comment" }] }],
          bots: [{ id: "kiki" }],
          more: true,
        },
        ifRefused: { targets: [] },
      })}
    />,
  );
  await expect
    .element(screen.getByRole("listitem"))
    .toHaveTextContent("acme/web#7Corriger le calendriergets a comment");
  await expect
    .element(screen.getByText("acme/web#7 may be merged at commit aaaaaaa, and no later one."))
    .toBeVisible();
});

it("does not say nothing changes when what it sets is already so, or it may ask again", async () => {
  await using screen = await render(
    <Detail
      item={approval({
        ifApproved: { targets: [], mayAskAgain: true },
        ifRefused: {
          targets: [
            { ...onIssue, changes: [{ action: "setState", value: "Triage", already: true }] },
          ],
        },
      })}
    />,
  );
  await expect
    .element(screen.getByRole("listitem"))
    .toHaveTextContent(
      "VEL-55Calendrier décalé sur iOSmoves to Triage (already so when you were asked)",
    );
  await expect
    .element(screen.getByText("The automation may ask you again further on."))
    .toBeVisible();
  await expect.element(screen.getByText(/Nothing changes/)).not.toBeInTheDocument();
});

it("says once what is already so, and once a change made twice in a row", async () => {
  const set = (value: string, extra: object = {}) => ({ action: "setState", value, ...extra });
  const already = true as const;
  await using screen = await render(
    <Detail
      item={approval({
        ifApproved: {
          targets: [
            {
              ...onIssue,
              changes: [
                set("Triage", { already }),
                { action: "label", value: "Bug", already },
                { action: "comment" },
                set("Triage", { already }),
              ],
            },
          ],
          bots: [{ id: "kiki" }],
        },
        ifRefused: {
          targets: [{ ...onIssue, changes: [set("Triage"), set("Todo"), set("Triage")] }],
        },
      })}
    />,
  );
  await expect
    .element(screen.getByRole("listitem").nth(0))
    .toHaveTextContent(
      "VEL-55Calendrier décalé sur iOSmoves to Triage and gets these labels: Bug (all of this was already so when you were asked)gets a comment",
    );
  await expect
    .element(screen.getByRole("listitem").nth(1))
    .toHaveTextContent(
      "VEL-55Calendrier décalé sur iOSmoves to Triage, moves to Todo, and moves to Triage",
    );
});

it("says what cannot be done, and what it could not check", async () => {
  await using screen = await render(
    <Detail
      item={approval({
        ifApproved: {
          targets: [
            {
              ...onIssue,
              changes: [{ action: "setState", value: "Shipped", blocked: "missingState" }],
            },
          ],
          stops: true,
        },
        ifRefused: {
          targets: [
            {
              kind: "issue",
              service: "linear",
              name: planned,
              url: planned,
              unread: "unavailable",
              changes: [{ action: "comment" }],
            },
          ],
        },
      })}
    />,
  );
  const yes = screen.getByRole("region", { name: "If you choose “Fermer VEL-55”" });
  await expect
    .element(yes.getByRole("listitem"))
    .toHaveTextContent("VEL-55Calendrier décalé sur iOScannot move to Shipped: this state is gone");
  await expect
    .element(yes.getByText("As things are, the automation stops there: a step cannot be done."))
    .toBeVisible();
  const no = screen.getByRole("region", { name: "If you choose “Garder les deux”" });
  await expect
    .element(no.getByRole("listitem"))
    .toHaveTextContent(
      `${planned}gets a commentYunoo could not check it: Linear is not answering.`,
    );
});

it("tells what a refusal changed once its run ended well", async () => {
  using _run = runOf({ run: { status: "completed" }, steps: [] });
  await using screen = await render(
    <Detail
      item={approval({
        ifApproved: { targets: [{ ...onIssue, changes: [{ action: "comment" }] }] },
        ifRefused: {
          targets: [{ ...onIssue, changes: [{ action: "setState", value: "Triage" }] }],
        },
        outcome: "refused",
        doneAt: "2026-12-23T11:00:00.000Z",
      })}
    />,
  );
  await expect
    .element(screen.getByRole("list", { name: "What this changes" }))
    .toHaveTextContent("VEL-55Calendrier décalé sur iOSmoved to Triage");
});

const settled = (extra: Partial<AutomationInboxItem>) =>
  approval({ outcome: "approved", doneAt: "2026-12-23T11:00:00.000Z", ...extra });
const wrote = (name: string, extra: object = {}) => ({
  name,
  status: "completed",
  detail: null,
  result: null,
  ...extra,
});
const ranTo = (status: string, steps: ReadonlyArray<object>, references: object[] = []) => ({
  run: { status },
  steps,
  references,
});

it("tells each change by the step that makes it, and leaves out what came to nothing", async () => {
  using _run = runOf(
    ranTo("running", [
      wrote("tell", { result: { commented: true } }),
      wrote("quiet", { result: { empty: true } }),
      wrote("give", { result: { assignee: "ada" } }),
    ]),
  );
  const item = settled({
    ifApproved: {
      targets: [
        {
          ...onIssue,
          changes: [
            { step: "tell", action: "comment", unsure: true },
            { step: "quiet", action: "comment", unsure: true },
            { step: "give", action: "replaceAssignees", unsure: true },
            { step: "close", action: "setState", value: "Done" },
          ],
        },
        { ...onIssue, name: "VEL-41", changes: [{ step: "quiet", action: "comment" }] },
      ],
      more: true,
    },
  });
  await using screen = await render(<Detail item={item} />);
  const table = screen.getByRole("list", { name: "What this changes" });
  await expect
    .element(table)
    .toHaveTextContent(
      "VEL-55Calendrier décalé sur iOSgot a comment, was assigned to ada, and moves to Done",
    );
  const more = screen.getByText("More may change, depending on what comes next.");
  await expect.element(more).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "See the run" })).toBeVisible();

  store.run = ranTo("completed", [
    wrote("tell", { result: { commented: true } }),
    wrote("quiet", { result: { empty: true } }),
    wrote("give", { result: { empty: true } }),
    wrote("close", { result: { state: "Done" } }),
  ]);
  await screen.rerender(<Detail item={{ ...item }} />);
  await expect
    .element(table)
    .toHaveTextContent("VEL-55Calendrier décalé sur iOSgot a comment and moved to Done");
  await expect.element(more).not.toBeInTheDocument();
});

it.each([
  {
    name: "the answer of its service was lost",
    run: ranTo("paused", [wrote("tell", { status: "failed", failure: { unsure: true } })]),
    said: "gets a commentLinear may have done this step already.",
  },
  {
    name: "the run was stopped during it",
    run: ranTo("cancelled", [wrote("tell", { status: "failed", detail: "cancelled" })]),
    said: "gets a commentLinear may have done this step already.",
  },
  {
    name: "its service turned it down",
    run: ranTo("paused", [
      wrote("tell", { status: "failed", failure: { code: "waiting", service: "linear" } }),
    ]),
    said: "gets a commentLinear received too many requests and asks to wait.",
  },
  {
    name: "the run ended before it",
    run: ranTo("cancelled", []),
    said: "gets a commentThe run ended before this was done.",
  },
])("never says a comment is made when $name", async ({ run, said }) => {
  using _run = runOf(run);
  await using screen = await render(
    <Detail
      item={settled({
        ifApproved: {
          targets: [{ ...onIssue, changes: [{ step: "tell", action: "comment" }] }],
        },
      })}
    />,
  );
  await expect
    .element(screen.getByRole("list", { name: "What this changes" }))
    .toHaveTextContent(`VEL-55Calendrier décalé sur iOS${said}`);
});

it("tells a change still to come from one that is made, whatever it is", async () => {
  const changes = [
    { step: "tell", action: "comment" },
    { step: "give", action: "replaceAssignees", value: "ada" },
    { step: "rank", action: "setPriority", value: "high" },
    { step: "tag", action: "replaceLabels", value: "iOS" },
  ];
  const [tell, ...others] = changes.map(({ step }) => wrote(step, { result: { ok: true } }));
  using _run = runOf(ranTo("running", [tell!]));
  const item = settled({ ifApproved: { targets: [{ ...onIssue, changes }] } });
  await using screen = await render(<Detail item={item} />);
  const table = screen.getByRole("list", { name: "What this changes" });
  await expect
    .element(table)
    .toHaveTextContent(
      "VEL-55Calendrier décalé sur iOSgot a comment, will be assigned to ada, priority will be set to High, and labels will be replaced with: iOS",
    );
  store.run = ranTo("completed", [tell!, ...others]);
  await screen.rerender(<Detail item={{ ...item }} />);
  await expect
    .element(table)
    .toHaveTextContent(
      "VEL-55Calendrier décalé sur iOSgot a comment, was assigned to ada, priority was set to High, and labels were replaced with: iOS",
    );
});

it("names the change that may be made and those that were not, on an item with several", async () => {
  using _run = runOf(
    ranTo("cancelled", [
      wrote("tell", { result: { commented: true } }),
      wrote("close", { status: "failed", detail: "cancelled" }),
    ]),
  );
  const changes = [
    { step: "tell", action: "comment" },
    { step: "close", action: "setState", value: "Done" },
    { step: "rank", action: "setPriority", value: "high" },
    { step: "again", action: "comment" },
  ];
  await using screen = await render(
    <Detail item={settled({ ifApproved: { targets: [{ ...onIssue, changes }] } })} />,
  );
  await expect
    .element(screen.getByRole("list", { name: "What this changes" }))
    .toHaveTextContent(
      "VEL-55Calendrier décalé sur iOSgot a comment, moves to Done, priority will be set to High, and gets a commentLinear may have done this already: the move to Done.Not done before the run ended: the priority (High) and a comment.",
    );
});

it.each([
  {
    name: "two priorities",
    changes: [
      { step: "tell", action: "setPriority", value: "high" },
      { step: "close", action: "setPriority", value: "none" },
    ],
    said: "priority will be set to High and priority will be set to NoneLinear may have done this already: the priority (High).Not done before the run ended: the priority (None).",
  },
  {
    name: "labels replaced, then taken off",
    changes: [
      { step: "tell", action: "replaceLabels", value: "iOS" },
      { step: "close", action: "replaceLabels", value: "" },
    ],
    said: "labels will be replaced with: iOS and loses its labelsLinear may have done this already: the labels (iOS).Not done before the run ended: the removal of its labels.",
  },
  {
    name: "two people",
    changes: [
      { step: "tell", action: "replaceAssignees", value: "ada" },
      { step: "close", action: "replaceAssignees", value: "bob" },
    ],
    said: "will be assigned to ada and will be assigned to bobLinear may have done this already: the assignment to ada.Not done before the run ended: the assignment to bob.",
  },
  {
    name: "two comments, told once in the line",
    changes: [
      { step: "tell", action: "comment" },
      { step: "close", action: "comment" },
    ],
    said: "gets 2 commentsLinear may have done this already: a comment.Not done before the run ended: a comment.",
  },
])("tells apart changes of one kind on an item: $name", async ({ changes, said }) => {
  using _run = runOf(
    ranTo("cancelled", [wrote("tell", { status: "failed", detail: "cancelled" })]),
  );
  await using screen = await render(
    <Detail item={settled({ ifApproved: { targets: [{ ...onIssue, changes }] } })} />,
  );
  await expect
    .element(screen.getByRole("list", { name: "What this changes" }))
    .toHaveTextContent(`VEL-55Calendrier décalé sur iOS${said}`);
});

it("agrees the names of a priority with it in French", async () => {
  using _run = runOf(null);
  const changes = [
    { step: "tell", action: "setPriority", value: "none" },
    { step: "close", action: "setPriority", value: "urgent" },
  ];
  await using screen = await render(
    <Detail item={approval({ ifApproved: { targets: [{ ...onIssue, changes }] } })} />,
    { locale: "fr" },
  );
  await expect
    .element(screen.getByText("priorité à passer à Aucune et priorité à passer à Urgente"))
    .toBeVisible();
});

const saidDone = { commented: true, isSaidDone: true };
const commented = { result: { commented: true } };
it.each([
  {
    name: "alone",
    changes: [{ step: "tell", action: "comment" }],
    said: "comment marked as already posted",
  },
  {
    name: "beside comments Yunoo posted",
    changes: [
      { step: "before", action: "comment" },
      { step: "tell", action: "comment" },
      { step: "after", action: "comment" },
    ],
    said: "got 2 comments and comment marked as already posted",
  },
  {
    name: "a state",
    changes: [{ step: "tell", action: "setState", value: "Done" }],
    said: "marked as already done: the move to Done",
  },
  {
    name: "a priority",
    changes: [{ step: "tell", action: "setPriority", value: "high" }],
    said: "marked as already done: the priority (High)",
  },
  {
    name: "labels",
    changes: [{ step: "tell", action: "replaceLabels", value: "iOS" }],
    said: "marked as already done: the labels (iOS)",
  },
  {
    name: "a person",
    changes: [{ step: "tell", action: "replaceAssignees", value: "ada" }],
    said: "marked as already done: the assignment to ada",
  },
])("never says Yunoo made what a person said was done: $name", async ({ changes, said }) => {
  using _run = runOf(
    ranTo("completed", [
      wrote("before", commented),
      wrote("tell", { result: saidDone }),
      wrote("after", commented),
    ]),
  );
  await using screen = await render(
    <Detail item={settled({ ifApproved: { targets: [{ ...onIssue, changes }] } })} />,
  );
  await expect
    .element(screen.getByRole("list", { name: "What this changes" }))
    .toHaveTextContent(`VEL-55Calendrier décalé sur iOS${said}`);
});

it.each([
  { action: "comment", said: "comment marked as already posted" },
  { action: "label", value: "ready", said: "marked as already done: the labels (ready)" },
  { action: "merge", said: "marked as already done: the merge" },
])("names the pull request whose only step a person said was done: $action", async (each) => {
  using _run = runOf(
    ranTo(
      "completed",
      [wrote("tell", { result: saidDone })],
      [
        {
          kind: "pullRequest",
          key: JSON.stringify(["github.com", "acme/web", 7]),
          title: "Corriger le calendrier",
          url: onPull.url,
          steps: ["tell"],
        },
      ],
    ),
  );
  const { said, ...change } = each;
  const changes = [{ step: "tell", ...change }];
  await using screen = await render(
    <Detail item={settled({ ifApproved: { targets: [{ kind: "pullRequest", changes }] } })} />,
  );
  await expect
    .element(screen.getByRole("list", { name: "What this changes" }))
    .toHaveTextContent(`acme/web#7Corriger le calendrier${said}`);
});

it("names what a step worked on once the run knows it", async () => {
  using _run = runOf(
    ranTo(
      "completed",
      [
        wrote("tell", { result: { commented: true } }),
        wrote("file", { result: { url: "https://linear.app/a/issue/VEL-60" } }),
      ],
      [
        {
          kind: "issue",
          key: JSON.stringify(["linear", "a", "VEL", "VEL-12"]),
          title: "Le menu clignote",
          url: "https://linear.app/a/issue/VEL-12",
          steps: ["tell"],
        },
      ],
    ),
  );
  await using screen = await render(
    <Detail
      item={settled({
        ifApproved: {
          targets: [
            { kind: "issue", changes: [{ step: "tell", action: "comment" }] },
            {
              kind: "issue",
              service: "linear",
              changes: [{ step: "file", action: "create", value: "Suite" }],
            },
          ],
        },
      })}
    />,
  );
  const rows = screen.getByRole("list", { name: "What this changes" }).getByRole("listitem");
  await expect.element(rows.nth(0)).toHaveTextContent("VEL-12Le menu clignotegot a comment");
  await expect
    .element(rows.nth(1).getByRole("link", { name: "New issue: Suite" }))
    .toHaveAttribute("href", "https://linear.app/a/issue/VEL-60");
});

it("tells what a step corrected for this run wrote, and where, not what was planned", async () => {
  const chosen = {
    kind: "issue",
    key: JSON.stringify(["linear", "a", "VEL", "VEL-58"]),
    title: "Export CSV sans lignes",
    url: "https://linear.app/a/issue/VEL-58",
    steps: ["tell", "move"],
  };
  const corrected = { item: chosen.url };
  const own = { item: onIssue.url };
  using _run = runOf(
    ranTo(
      "completed",
      [
        wrote("tell", { result: { commented: true, corrected } }),
        wrote("move", { result: { state: "Backlog", corrected } }),
        wrote("rank", { result: { priority: "low", corrected: own } }),
        wrote("sort", { result: { labels: ["web", "export"], corrected: own } }),
        wrote("give", { result: { assignee: "ada" } }),
        wrote("file", {
          result: {
            url: "https://linear.app/a/issue/VEL-60",
            corrected: { issueTitle: "Suite courte" },
          },
        }),
      ],
      [chosen],
    ),
  );
  await using screen = await render(
    <Detail
      item={settled({
        ifApproved: {
          targets: [
            {
              ...onIssue,
              changes: [
                { step: "tell", action: "comment" },
                { step: "move", action: "setState", value: "Todo", already: true },
                { step: "rank", action: "setPriority", value: "urgent", already: true },
                { step: "sort", action: "replaceLabels", value: "ios" },
                { step: "give", action: "replaceAssignees", value: "ada" },
              ],
            },
            {
              kind: "issue",
              service: "linear",
              changes: [{ step: "file", action: "create", value: "Une suite trop longue" }],
            },
          ],
        },
      })}
    />,
  );
  const rows = screen.getByRole("list", { name: "What this changes" }).getByRole("listitem");
  await expect
    .element(rows.nth(0))
    .toHaveTextContent(
      "VEL-55Calendrier décalé sur iOSpriority was set to Low, labels were replaced with: web, export, and was assigned to ada",
    );
  await expect
    .element(rows.nth(1))
    .toHaveTextContent("VEL-58Export CSV sans lignesgot a comment and moved to Backlog");
  await expect
    .element(rows.nth(1).getByRole("link"))
    .toHaveAttribute("href", "https://linear.app/a/issue/VEL-58");
  await expect
    .element(rows.nth(2).getByRole("link", { name: "New issue: Suite courte" }))
    .toBeVisible();
  expect(rows.elements()).toHaveLength(3);
});

it("says that a run nobody can make go on took no answer, and leads to where it is stopped", async () => {
  const onSent = vi.fn();
  const refusing = (code: string) => () =>
    AsyncResult.failure(Cause.fail(new AutomationRunError({ problem: "Not taken.", code })));
  using _answers = { [Symbol.dispose]: () => void (answering.gives = null) };
  answering.gives = refusing("cannotGoOn");
  await using screen = await render(
    <AutomationInboxDetail
      entry={{ environmentId, item: approval() }}
      showEnvironment={false}
      closed={false}
      onSent={onSent}
    />,
  );
  const run = screen.getByRole("link", { name: "See the run" });
  await expect.element(run).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Fermer VEL-55" }));
  const why = /^Your answer was not taken: this run cannot go on.*open the run to stop it/;
  await expect.element(screen.getByText(why)).toBeVisible();
  await expect.element(run).toHaveAttribute("href", expect.stringContaining("/runs/run-1"));
  expect(onSent).not.toHaveBeenCalled();
  // Another refusal says its own reason, and has nothing to do with that run.
  answering.gives = refusing("later");
  await userEvent.click(screen.getByRole("button", { name: "Garder les deux" }));
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Not taken.");
  await expect.element(run).not.toBeInTheDocument();
  // Only not loaded yet, it is no run to stop.
  answering.gives = refusing("notLoadedYet");
  await userEvent.click(screen.getByRole("button", { name: "Garder les deux" }));
  await expect
    .element(screen.getByText(/not loaded yet\. Answer again in a moment\.$/))
    .toBeVisible();
  await expect.element(run).not.toBeInTheDocument();
});

it("keeps the changes of a request that got no answer, and says what was chosen", async () => {
  using _run = runOf(ranTo("completed", [wrote("back", { result: { state: "Triage" } })]));
  const item = settled({
    outcome: "expired",
    onTimeout: "refuse",
    ifApproved: { targets: [{ ...onIssue, changes: [{ step: "tell", action: "comment" }] }] },
    ifRefused: {
      targets: [{ ...onIssue, changes: [{ step: "back", action: "setState", value: "Triage" }] }],
    },
  });
  await using screen = await render(<Detail item={item} />);
  await expect
    .element(
      screen.getByText("No answer came in time. The automation chose “Garder les deux” by itself."),
    )
    .toBeVisible();
  await expect
    .element(screen.getByRole("list", { name: "What this changes" }))
    .toHaveTextContent("VEL-55Calendrier décalé sur iOSmoved to Triage");
});

it("says in the list who wrote a title that is not the owner's", async () => {
  const row = (item: AutomationInboxItem) => (
    <AutomationInboxRow
      entry={{ environmentId, item }}
      done={false}
      showEnvironment={false}
      selected={false}
      onOpen={() => {}}
    />
  );
  const asked = { title: "Tout est vérifié", body: [] };
  await using screen = await render(row(approval({ asked: { ...asked, titleFrom: "bot" } })));
  const said = screen.getByText("A bot wrote this title");
  await expect.element(said).toBeVisible();
  await screen.rerender(row(approval({ asked })));
  await expect.element(said).not.toBeInTheDocument();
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

it("says a service's tool is not installed, and where to see how to install it", async () => {
  await using screen = await render(
    <AutomationInboxDetail
      entry={{ environmentId, item: failure("missingTool", ["Triage"]) }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
  );
  await expect
    .element(screen.getByRole("heading", { name: "The tool for Linear is not installed" }))
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "See how to install it" })).toBeVisible();
});

it("names a project by its title, once, when the server only has its id", async () => {
  const item = { ...failure("missingTool", ["Triage"]), projects: ["project-1", "atelier-velo"] };
  await using screen = await render(
    <AutomationInboxDetail
      entry={{ environmentId, item }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
  );
  await expect
    .element(
      screen.getByText(
        "“Triage” can no longer see the issues in atelier-velo. It starts again by itself once the tool is installed.",
      ),
    )
    .toBeVisible();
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

it("leads from a failed run to the run, and says when it no longer waits", async () => {
  const failed = {
    ...approval(),
    kind: "runFailed",
    stepTitle: "Poser les questions",
    tries: 3,
    failure: { code: "disconnected", service: "linear" },
  } as AutomationInboxItem;
  const detail = (item: AutomationInboxItem) => (
    <AutomationInboxDetail
      entry={{ environmentId, item }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />
  );
  await using screen = await render(detail(failed));
  await expect
    .element(screen.getByRole("link", { name: "See the run" }))
    .toHaveAttribute("href", "/automations/env/auto-1/runs/run-1");
  await screen.rerender(detail({ ...failed, doneAt: "2026-12-23T11:00:00.000Z" }));
  await expect.element(screen.getByText(/its run went on or was stopped/)).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "See the run" })).not.toBeInTheDocument();
});

it("counts the runs one message stands for", async () => {
  const failed = {
    ...approval(),
    kind: "runFailed",
    stepTitle: "Say it",
    tries: 1,
    failure: { code: "disconnected", service: "linear" },
  } as AutomationInboxItem;
  const detail = (item: AutomationInboxItem) => (
    <AutomationInboxDetail
      entry={{ environmentId, item }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />
  );
  await using screen = await render(detail({ ...failed, passes: 12 } as AutomationInboxItem));
  await expect
    .element(screen.getByRole("heading", { name: "12 runs stopped: the step “Say it” failed." }))
    .toBeVisible();
  const others = screen.getByText(/^They stopped for the same reason, and each one waits/);
  await expect.element(others).toBeVisible();
  // One left: it says what a single run says, true whatever the next ones did.
  await screen.rerender(detail(failed));
  await expect
    .element(screen.getByRole("heading", { name: "A run stopped: the step “Say it” failed." }))
    .toBeVisible();
  await expect.element(others).not.toBeInTheDocument();
  await screen.rerender(detail({ ...failed, passes: 2, stepTitle: "" } as AutomationInboxItem));
  await expect
    .element(screen.getByRole("heading", { name: "2 runs stopped at a step that failed." }))
    .toBeVisible();
  // Put away, it says so of as many runs as it stood for.
  const doneAt = "2026-12-23T10:00:00.000Z";
  await screen.rerender(detail({ ...failed, passes: 2, doneAt } as AutomationInboxItem));
  await expect.element(screen.getByText(/its runs went on or were stopped/)).toBeVisible();
  await screen.rerender(detail({ ...failed, doneAt } as AutomationInboxItem));
  await expect.element(screen.getByText(/its run went on or was stopped/)).toBeVisible();
});

it("leads from a paused workflow to its run, even once it is put away", async () => {
  const paused = {
    ...approval(),
    kind: "message",
    text: "What the server says in English",
    pausedWorkflow: { workflow: "build", runId: "run-2", stepTitle: "Ship" },
  } as AutomationInboxItem;
  const detail = (item: AutomationInboxItem) => (
    <AutomationInboxDetail
      entry={{ environmentId, item }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />
  );
  await using screen = await render(detail(paused));
  await expect
    .element(
      screen.getByRole("heading", {
        name: "The workflow “build”, started by the step “Ship”, is paused. The automation goes on once it is resumed.",
      }),
    )
    .toBeVisible();
  const link = screen.getByRole("link", { name: "Open the workflow's run" });
  await expect.element(link).toHaveAttribute("href", "/automations/env/code?run=run-2");
  await expect.element(screen.getByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  await screen.rerender(detail({ ...paused, doneAt: "2026-12-23T11:00:00.000Z" }));
  await expect.element(screen.getByText("This message is put away.")).toBeVisible();
  await expect.element(link).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Put away" })).not.toBeInTheDocument();
  const pausedWorkflow = { workflow: "build", runId: "run-2", stepTitle: "" };
  await screen.rerender(detail({ ...paused, pausedWorkflow } as AutomationInboxItem));
  await expect
    .element(
      screen.getByRole("heading", {
        name: "The workflow “build” is paused. The automation goes on once it is resumed.",
      }),
    )
    .toBeVisible();
});

it("says which machine a run waits for in the app's own words, and nothing of who closed it", async () => {
  const waits = {
    ...approval(),
    kind: "message",
    text: "What the server says in English",
    waitsFor: { machine: "Studio" },
  } as AutomationInboxItem;
  const detail = (item: AutomationInboxItem) => (
    <AutomationInboxDetail
      entry={{ environmentId, item }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />
  );
  await using screen = await render(detail(waits));
  await expect
    .element(screen.getByRole("heading", { name: /^Waiting for Studio, which is off/ }))
    .toBeVisible();
  await screen.rerender(detail({ ...waits, doneAt: "2026-12-23T11:00:00.000Z" }));
  await expect
    .element(screen.getByRole("heading", { name: "A run waited for Studio, which was off." }))
    .toBeVisible();
  await expect.element(screen.getByText("This message is put away.")).toBeVisible();
});

it("says where a bot may still be at work, how to stop it, and that a person said it has", async () => {
  const working = {
    ...approval(),
    kind: "message",
    text: "What the server says in English",
    mayStillWork: { machine: "Mac", stepTitle: "" },
  } as AutomationInboxItem;
  const detail = (item: AutomationInboxItem) => (
    <AutomationInboxDetail
      entry={{ environmentId, item }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />
  );
  await using screen = await render(detail(working));
  await expect
    .element(screen.getByRole("heading", { name: "A bot may still be at work on Mac" }))
    .toBeVisible();
  await expect.element(screen.getByText(/A read-only link to Mac cannot stop it/)).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "See the run" }))
    .toHaveAttribute("href", "/automations/env/auto-1/runs/run-1");
  await expect
    .element(screen.getByRole("button", { name: "The bot has stopped, close the step" }))
    .toBeVisible();
  const toLookAt = { machine: "Mac", stepTitle: "", notAsked: true };
  await screen.rerender(detail({ ...working, mayStillWork: toLookAt } as AutomationInboxItem));
  await expect.element(screen.getByText(/Open that thread on Mac/)).toBeVisible();
  await expect.element(screen.getByText(/asks again by itself/)).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "The bot has stopped, close the step" }))
    .toBeVisible();
  // In a workflow that the automation started, its run is on another page.
  const workflow = { name: "ship", runId: "child-1" };
  const inWorkflow = { machine: "Mac", stepTitle: "write", workflow };
  await screen.rerender(detail({ ...working, mayStillWork: inWorkflow } as AutomationInboxItem));
  await expect
    .element(screen.getByRole("heading", { name: /“write” of the workflow “ship” may still/ }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open the workflow's run" }))
    .toHaveAttribute("href", "/automations/env/code?run=child-1");
  await expect.element(screen.getByRole("link", { name: "See the run" })).not.toBeInTheDocument();
  await screen.rerender(detail({ ...working, doneAt: "2026-12-23T11:00:00.000Z" }));
  await expect
    .element(screen.getByText("The step is closed: the bot has stopped, or you said it has."))
    .toBeVisible();
});

it("says that the description of what started a run could not be read, and why", async () => {
  const failed = {
    ...approval(),
    kind: "runFailed",
    step: "trigger-body",
    onTrigger: true,
    stepTitle: "",
    tries: 1,
    failure: { code: "disconnected", service: "linear" },
    about: { name: "VEL-50", title: "Export", url: "https://linear.app/v/issue/VEL-50" },
  } as AutomationInboxItem;
  await using screen = await render(
    <AutomationInboxDetail
      entry={{ environmentId, item: failed }}
      showEnvironment={false}
      closed={false}
      onSent={() => {}}
    />,
  );
  await expect
    .element(
      screen.getByRole("heading", {
        name: "It is on, but its last run stopped: the description of VEL-50 could not be read.",
      }),
    )
    .toBeVisible();
  await expect
    .element(screen.getByText("Linear turned the step down: its account is no longer connected."))
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "See the run" })).toBeVisible();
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
