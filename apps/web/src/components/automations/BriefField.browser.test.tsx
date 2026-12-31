import type { TiptapEditorHTMLElement } from "@tiptap/core";
import type { AutomationValue, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { type ComponentProps, useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { InfoGroups } from "./automationFields";
import { InfoLooks } from "./automationInfos";
import { BriefField } from "./BriefField";
import { skillsOfBot } from "./briefSkills";
import "~/index.css";

const disk = vi.hoisted(() => ({
  files: new Array<string>(),
  asked: new Array<string>(),
}));

vi.mock(import("~/state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock("~/state/use-atom-query-runner", () => ({
  useAtomQueryRunner: () => (target: { input: { paths: ReadonlyArray<string> } }) => {
    disk.asked.push(...target.input.paths);
    return Promise.resolve(
      AsyncResult.success({
        entries: target.input.paths.map((path) =>
          disk.files.includes(path) ? { kind: "file" } : null,
        ),
      }),
    );
  },
}));
vi.mock(import("~/state/queries"), async (original) => ({
  ...(await original()),
  useComposerPathSearch: (target) =>
    ({
      entries:
        target.query === null
          ? []
          : [
              { path: "docs/plan.md", kind: "file" as const },
              { path: "docs/journal.md", kind: "file" as const },
            ].filter(({ path }) => path.includes(target.query ?? "")),
      isPending: false,
    }) as never,
}));

const SKILLS = {
  title: "Skills of Félix",
  otherSaid: "Félix does not have this skill",
  ...skillsOfBot(
    ["proofread", "write-letter"].map((name) => ({
      name,
      description: `What ${name} does`,
      category: "writing",
      versions: [],
      botIds: [],
    })),
    ["proofread", "open-pull-request"],
    "/work/pottery",
  ),
};
const PLACES = {
  environmentId: "mac" as EnvironmentId,
  project: { title: "pottery", folder: "/work/pottery" },
  botFolder: "/bots/felix",
  areAllKnown: true,
};
const TITLE = { step: "trigger", path: ["title"] };

/** The field over a value kept as the automation keeps it, with what was sent up. */
const field = (first: AutomationValue, props: Partial<ComponentProps<typeof BriefField>> = {}) => {
  disk.files = ["/work/pottery/docs/plan.md", "/bots/felix/skills/proofread/notes.md"];
  disk.asked = [];
  const kept = { value: first, sent: 0, set: (_value: AutomationValue) => {} };
  function Kept() {
    const [value, setValue] = useState(first);
    kept.set = setValue;
    return (
      <InfoLooks value={() => ({ label: "Title", Icon: "span", lost: false })}>
        <InfoGroups
          value={[
            {
              step: "trigger",
              name: "A new issue",
              Icon: "span",
              infos: [{ path: ["title"], label: "Title", example: null }],
            },
          ]}
        >
          <BriefField
            label="Brief"
            name="brief"
            hint="Tell Félix what to do."
            value={value}
            skills={SKILLS}
            places={PLACES}
            takesInfos
            onChange={(next) => {
              kept.value = next;
              kept.sent += 1;
              setValue(next);
            }}
            {...props}
          />
        </InfoGroups>
      </InfoLooks>
    );
  }
  return { kept, element: <Kept /> };
};
const textOf = (value: AutomationValue) =>
  value.map((part) => ("text" in part ? part.text : "{info}")).join("");
const editorIn = (element: Element) => (element as TiptapEditorHTMLElement).editor!;

const WRITTEN = `## Each link

1. Open it with $proofread, _calmly_, then \`docs/plan.md\`.
* __Never__ guess
\t- [X] sent


\`\`\`sh
pnpm build
\`\`\`
See [the catalog](https://pottery.example/winter_1), then **stop**.
`;

it("saves nothing of a brief that is only read, wherever the caret goes", async () => {
  const { element, kept } = field([{ text: WRITTEN }, { ref: TITLE }, { text: " **{x}**" }]);
  await using screen = await render(element);
  const brief = screen.getByRole("textbox", { name: "Brief" });
  await userEvent.click(brief);
  const editor = editorIn(brief.element());
  await act(() => {
    for (let at = 1; at < editor.state.doc.content.size; at += 1)
      editor.commands.setTextSelection(at);
    editor.commands.selectAll();
  });
  await userEvent.keyboard("{ArrowUp}{ArrowDown}{Control>}a{/Control}{ArrowRight}");
  expect(kept.sent).toBe(0);
});

it("puts in a skill, a file and an info from the keys, and gives back what was typed", async () => {
  const { element, kept } = field([]);
  await using screen = await render(element);
  await userEvent.click(screen.getByRole("textbox", { name: "Brief" }));
  await userEvent.keyboard("Read $proo");
  await expect.element(page.getByRole("option", { name: /^proofread/ })).toBeVisible();
  await userEvent.keyboard("{Enter}then @pla");
  await expect.element(page.getByRole("option", { name: /^plan.md/ })).toBeVisible();
  await userEvent.keyboard("{Enter}");
  // A badge at once, in the field still being written in.
  await vi.waitFor(() =>
    expect(document.querySelector("[data-badge=file]")?.textContent).toBe("plan.md"),
  );
  await userEvent.click(screen.getByRole("button", { name: "Insert" }));
  await userEvent.click(page.getByRole("option", { name: /^Title/ }));
  await userEvent.keyboard("for $5 /nothing{Enter}end");
  await vi.waitFor(() =>
    expect(kept.value).toEqual([
      { text: "Read $proofread then [plan.md](docs/plan.md) " },
      { ref: TITLE },
      { text: " for $5 /nothing\nend" },
    ]),
  );
});

it("shows a file's link as its badge, whatever the sentence puts after it", async () => {
  const value = [
    { text: "Read [plan.md](docs/plan.md), [a_b.md](docs/a_b.md). `[c.md](c.md),` [Docs](x y)." },
  ];
  const { element, kept } = field(value);
  await using screen = await render(element);
  const brief = screen.getByRole("textbox", { name: "Brief" });
  await expect.element(brief).toHaveTextContent("Read plan.md, a_b.md. [c.md](c.md), [Docs](x y).");
  await userEvent.click(brief);
  await userEvent.keyboard("{Control>}{End}{/Control} Go");
  await vi.waitFor(() => expect(kept.value).toEqual([{ text: `${value[0]!.text} Go` }]));
});

it("copies, pastes and undoes a brief whole, its infos and its marks included", async () => {
  const value = [{ text: "- a **b** $proofread\n\n```\nx\n```\n" }, { ref: TITLE }];
  const { element, kept } = field(value);
  await using screen = await render(element);
  await userEvent.click(screen.getByRole("textbox", { name: "Brief" }));
  await userEvent.keyboard("{Control>}ax{/Control}");
  await vi.waitFor(() => expect(kept.value).toEqual([]));
  await userEvent.keyboard("{Control>}v{/Control}");
  await vi.waitFor(() => expect(kept.value).toEqual(value));
  await userEvent.keyboard("{Control>}z{/Control}");
  await vi.waitFor(() => expect(kept.value).toEqual([]));
  await userEvent.keyboard("{Control>}z{/Control}");
  await vi.waitFor(() => expect(kept.value).toEqual(value));
});

it("shows what a brief names that is gone, and looks for files nowhere but in its folders", async () => {
  const { element, kept } = field([
    {
      text: "Use $proofread $write-letter $gone-skill, @docs/plan.md @docs/old.md, `skills/proofread/notes.md` `/etc/passwd` `../out.md`",
    },
  ]);
  await using screen = await render(element);
  await expect.element(screen.getByTitle("This file was not found")).toHaveTextContent("old.md");
  await expect.element(screen.getByTitle("No skill has this name")).toHaveTextContent("gone-skill");
  await expect.element(screen.getByText("skills/proofread/notes.md")).toHaveClass("brief-badge");
  await expect.element(screen.getByText("/etc/passwd")).not.toHaveClass("brief-badge");
  expect(disk.asked.every((path) => /^\/(work\/pottery|bots\/felix)\/(?!.*\.\.)/.test(path))).toBe(
    true,
  );
  await userEvent.click(screen.getByTitle("Félix does not have this skill"));
  await userEvent.click(page.getByRole("button", { name: "Take out" }));
  await vi.waitFor(() =>
    expect(textOf(kept.value)).toMatch(/^Use \$proofread \$gone-skill, @docs\/plan\.md/),
  );
});

it("shows a brief changed elsewhere, and what is typed next is of that one", async () => {
  const { element, kept } = field([{ text: "Mine" }]);
  await using screen = await render(element);
  const brief = screen.getByRole("textbox", { name: "Brief" });
  await userEvent.click(brief);
  await userEvent.keyboard("{End} typed");
  await vi.waitFor(() => expect(textOf(kept.value)).toBe("Mine typed"));
  await act(() => kept.set([{ text: "* Theirs\n* again" }]));
  await expect.element(brief).toHaveTextContent("Theirsagain");
  await userEvent.keyboard("{Control>}{End}{/Control}!");
  await vi.waitFor(() => expect(textOf(kept.value)).toBe("* Theirs\n* again!"));
});

const CHIPS =
  "[Terminal 1](yunoo-context://v1/terminal/terminal_1) [Assistant quote](yunoo-citation://v1/a/b/c?text=A+quote.&start=0&end=8&prefix=&suffix=)";

it.each([
  ["longer than a part may be", "a".repeat(10_001)],
  ["with a reference and a citation of the chat", CHIPS],
])("opens and takes in a text %s, and keeps it when a letter is typed", async (_name, text) => {
  const opened = field([{ text }]);
  {
    await using screen = await render(opened.element);
    const brief = screen.getByRole("textbox", { name: "Brief" });
    await expect.element(brief).toHaveTextContent(text);
    await userEvent.click(brief);
    await userEvent.keyboard("{Control>}{End}{/Control}b");
    await vi.waitFor(() => expect(textOf(opened.kept.value)).toBe(`${text}b`));
  }
  const pasted = field([]);
  await using screen = await render(pasted.element);
  const brief = screen.getByRole("textbox", { name: "Brief" });
  await userEvent.click(brief);
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  brief
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(textOf(pasted.kept.value)).toBe(text));
  await userEvent.keyboard("b");
  await vi.waitFor(() => expect(textOf(pasted.kept.value)).toBe(`${text}b`));
});

it("shows a skill written as code as a badge, with its sign or without", async () => {
  const text = "Use `$proofread`, `proofread`, `$write-letter` and `$HOME`.";
  const { element, kept } = field([{ text }]);
  await using screen = await render(element);
  const badge = screen.getByText("$proofread", { exact: true });
  await expect.element(badge).toHaveAttribute("data-badge", "skill");
  await expect
    .element(screen.getByText("proofread", { exact: true }))
    .toHaveAttribute("data-badge", "skill");
  await expect.element(screen.getByText("$HOME")).not.toHaveAttribute("data-badge");
  await userEvent.click(badge);
  await expect.element(page.getByText("What proofread does")).toBeVisible();
  expect(kept.sent).toBe(0);
  await userEvent.keyboard("{Escape}");
  // Its sign goes with it.
  await userEvent.click(screen.getByTitle("Félix does not have this skill"));
  await userEvent.click(page.getByRole("button", { name: "Take out" }));
  await vi.waitFor(() =>
    expect(textOf(kept.value)).toBe("Use `$proofread`, `proofread`, and `$HOME`."),
  );
});

it("never cuts a badge in two, and shortens one wider than its line", async () => {
  const long = `skills/${"very-long-folder/".repeat(4)}notes.md`;
  const lines = Array.from({ length: 30 }, (_, at) => `${"a".repeat(at)} \`docs/plan.md\``);
  const { element } = field([
    { text: ["@docs/plan.md `docs/plan.md`", ...lines, `\`${long}\``].join("\n") },
  ]);
  disk.files.push(`/work/pottery/${long}`);
  await using screen = await render(<div style={{ width: 272 }}>{element}</div>);
  const shortened = screen.getByText(long);
  await expect.element(shortened).toHaveClass("brief-badge");
  const badges = [...document.querySelectorAll("code > .brief-badge")];
  expect(badges).toHaveLength(32);
  expect(badges.map((badge) => badge.getClientRects().length)).toEqual(badges.map(() => 1));
  const wide = shortened.element();
  expect(wide.scrollWidth).toBeGreaterThan(wide.clientWidth);
  const paragraph = wide.closest("p")!;
  expect(wide.getBoundingClientRect().right).toBeLessThanOrEqual(
    paragraph.getBoundingClientRect().right + 0.5,
  );
  // On its line as the badge of a file marked with `@`.
  const marked = document.querySelector(".brief-badge[data-badge=file]:not(code > *)")!;
  expect(badges[0]!.getBoundingClientRect().top).toBeCloseTo(marked.getBoundingClientRect().top, 0);
});

const CITED = ["letter", "invoice", "gone-skill", "old.md", "poster", "label"];
const LISTED = `Before:

- Take \`$letter\`, \`invoice\`, $gone-skill, @docs/old.md, \`$poster\` and \`label\` too.
- Then stop.
`;
const CITED_AS = ["`$letter`", "`invoice`", "$gone-skill", "@docs/old.md", "`$poster`", "`label` "];

it.each([[[0, 1, 2, 3, 4, 5]], [[5, 4, 3, 2, 1, 0]], [[2, 0, 4, 1, 5, 3]], [[3, 5, 0, 4, 2, 1]]])(
  "opens the card by the badge that is clicked, in the order %j",
  async (order) => {
    await page.viewport(1000, 800);
    const library = ["letter", "invoice", "poster", "label"].map((name) => ({
      name,
      description: "",
      category: "writing",
      versions: [],
      botIds: [],
    }));
    const { element, kept } = field([{ text: LISTED }], {
      skills: { ...SKILLS, ...skillsOfBot(library, [], "/work/pottery") },
    });
    await using screen = await render(<div style={{ width: 900 }}>{element}</div>);
    await expect.element(screen.getByTitle("This file was not found")).toBeVisible();
    const card = page.getByRole("dialog");
    for (const index of order) {
      const name = CITED[index]!;
      const badge = screen.getByText(new RegExp(`^\\$?${name}$`));
      const at = badge.element().getBoundingClientRect();
      await userEvent.click(badge);
      await expect.element(card.getByRole("heading", { name })).toBeVisible();
      await vi.waitFor(() => {
        const shown = card.element().getBoundingClientRect();
        expect(Math.abs(shown.top - at.bottom)).toBeLessThan(16);
        // The marks of code, once shown, move what follows on the line.
        expect(Math.abs(shown.left - at.left)).toBeLessThan(40);
      });
    }
    await userEvent.click(card.getByRole("button", { name: "Take out" }));
    await vi.waitFor(() =>
      expect(textOf(kept.value)).toBe(LISTED.replace(CITED_AS[order.at(-1)!]!, "")),
    );
    await expect.element(card).not.toBeInTheDocument();
  },
);
