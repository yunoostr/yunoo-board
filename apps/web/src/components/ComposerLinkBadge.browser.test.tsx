import "~/index.css";

import type { Editor, TiptapEditorHTMLElement } from "@tiptap/core";
import type { LinearReferenceAnswer } from "@yunoo/client-runtime/state/linear-workspace";
import { createRef, useState, useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../test/render";
import {
  type ComposerPromptEditorHandle,
  ComposerPromptEditorTiptap,
} from "./ComposerPromptEditorTiptap";

const linear = vi.hoisted(() => ({
  answer: null as LinearReferenceAnswer | null,
  listeners: new Set<() => void>(),
}));
vi.mock(import("~/state/linearWorkspace"), async (original) => ({
  ...(await original()),
  useLinearReference: () =>
    useSyncExternalStore(
      (listener) => {
        linear.listeners.add(listener);
        return () => void linear.listeners.delete(listener);
      },
      () => linear.answer,
    ),
}));

const ISSUE = "https://linear.app/pottery/issue/ATL-12/fire-the-january-kiln";
const PULL = "https://github.com/acme/site/pull/48";
const SITE = "https://pottery.example/a_b_c?x=1&y=2";

async function composer(first = "", props: { rich?: boolean; literal?: boolean } = {}) {
  linear.answer = null;
  const draft = { value: first, changes: 0, set: (_value: string) => {} };
  const handle = createRef<ComposerPromptEditorHandle>();
  function Composer() {
    const [prompt, setPrompt] = useState({ value: first, cursor: first.length });
    draft.set = (value) => setPrompt({ value, cursor: value.length });
    return (
      <ComposerPromptEditorTiptap
        ariaLabel="Message"
        editorRef={handle}
        value={prompt.value}
        cursor={prompt.cursor}
        richTextEnabled={props.rich ?? true}
        literalText={props.literal ?? false}
        contextRecords={new Map()}
        skills={[]}
        disabled={false}
        placeholder=""
        onChange={(value, cursor) => {
          draft.value = value;
          draft.changes += 1;
          setPrompt({ value, cursor });
        }}
        onPaste={() => {}}
      />
    );
  }
  const screen = await render(<Composer />);
  const box = screen.getByRole("textbox", { name: "Message" });
  const editor = (box.element() as TiptapEditorHTMLElement).editor!;
  {
    // ProseMirror writes the caret again 20 ms after the focus, over the first key.
    using _timers = fakeTimers();
    await act(async () => {
      editor.commands.focus("end");
    });
    await vi.waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
    vi.runOnlyPendingTimers();
  }
  return Object.assign(screen, { draft, editor });
}

const paste = (editor: Editor, text: string, html?: string) =>
  act(async () => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    if (html !== undefined) clipboardData.setData("text/html", html);
    editor.view.dom.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, cancelable: true, bubbles: true }),
    );
  });
const copied = (editor: Editor) => {
  const clipboardData = new DataTransfer();
  editor.view.dom.dispatchEvent(
    new ClipboardEvent("copy", { clipboardData, cancelable: true, bubbles: true }),
  );
  return clipboardData.getData("text/plain");
};
/** The draft as it reads: each badge between brackets. */
const shown = (editor: Editor) =>
  editor.state.doc.textBetween(0, editor.state.doc.content.size, "\n", (node) =>
    node.type.name === "composer-link" ? `[${String(node.attrs.source)}]` : "?",
  );

it.each([
  { pasted: ISSUE, draft: ISSUE, reads: `[${ISSUE}]` },
  {
    pasted: `see ${PULL}, then go`,
    draft: `see ${PULL}, then go`,
    reads: `see [${PULL}], then go`,
  },
  { pasted: `(${SITE})`, draft: `(${SITE})`, reads: `([${SITE}])` },
  {
    pasted: `- ${SITE}\n- **${PULL}**`,
    draft: `- ${SITE}\n- **${PULL}**`,
    reads: `[${SITE}]\n**[${PULL}]**`,
  },
  { pasted: `\`${ISSUE}\` ok`, draft: `\`${ISSUE}\` ok`, reads: `${ISSUE} ok` },
  { pasted: `[the kiln](${ISSUE})`, draft: `[the kiln](${ISSUE})`, reads: `[the kiln](${ISSUE})` },
  {
    pasted: "https://a.example/$x$ ok",
    draft: "https://a.example/$x$ ok",
    reads: "[https://a.example/$x$] ok",
  },
])("shows the addresses of a pasted text as badges, and sends $pasted", async (row) => {
  await using screen = await composer();
  await paste(screen.editor, row.pasted);
  expect(shown(screen.editor)).toBe(row.reads);
  expect(screen.draft.value).toBe(row.draft);
});

it("names the badge from the address, then from Linear, on a line that keeps its height", async () => {
  await using screen = await composer();
  await paste(screen.editor, ISSUE);
  const badge = screen.getByRole("link", { name: "Fire the january kiln, ATL-12" });
  await expect.element(badge).toBeVisible();
  const line = screen.editor.view.dom.querySelector("p")!;
  const before = line.getBoundingClientRect().height;
  await act(async () => {
    linear.answer = {
      connected: true,
      summary: {
        title: "Fire the January kiln with the glazes the new supplier sent us last week",
        status: { name: "In progress", type: "started", color: "#f2c94c" },
        person: null,
        project: null,
      },
    };
    for (const listener of linear.listeners) listener();
  });
  await expect
    .element(screen.getByRole("link", { name: /^Fire the January kiln with/ }))
    .toBeVisible();
  expect(line.getBoundingClientRect().height).toBe(before);
  expect(screen.draft.value).toBe(ISSUE);
});

it("gives back the address as text on the first undo, and takes it out on the next", async () => {
  await using screen = await composer("before ");
  await paste(screen.editor, ISSUE);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(shown(screen.editor)).toBe(`before ${ISSUE}`);
  expect(screen.draft.value).toBe(`before ${ISSUE}`);
  await userEvent.keyboard(" ok");
  expect(shown(screen.editor)).toBe(`before ${ISSUE} ok`);
  await userEvent.keyboard("{Control>}z{/Control}{Control>}z{/Control}");
  expect(screen.draft.value).toBe("before ");
  await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  expect(screen.draft.value).toBe(`before ${ISSUE} ok`);
});

it("erases, selects and copies a badge as one object", async () => {
  await using screen = await composer(`a ${ISSUE} b`);
  const { editor } = screen;
  expect(shown(editor)).toBe(`a [${ISSUE}] b`);
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{Shift>}{ArrowLeft}{/Shift}");
  expect(copied(editor)).toBe(ISSUE);
  await userEvent.keyboard("{ArrowRight}{Backspace}");
  await vi.waitFor(() => expect(screen.draft.value).toBe("a  b"));
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(shown(editor)).toBe(`a [${ISSUE}] b`);
});

it("waits for the end of a typed address, and leaves it as text once undone", async () => {
  await using screen = await composer();
  await userEvent.keyboard("see https://a.example/kiln");
  expect(shown(screen.editor)).toBe("see https://a.example/kiln");
  await userEvent.keyboard(", ");
  expect(shown(screen.editor)).toBe("see [https://a.example/kiln], ");
  expect(screen.draft.value).toBe("see https://a.example/kiln, ");
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(shown(screen.editor)).toBe("see https://a.example/kiln, ");
  await userEvent.keyboard("so");
  expect(shown(screen.editor)).toBe("see https://a.example/kiln, so");
  await userEvent.keyboard(" www.a.example{Shift>}{Enter}{/Shift}x");
  expect(shown(screen.editor)).toBe("see https://a.example/kiln, so [www.a.example]\nx");
});

it.each([
  { typed: "x", draft: `${SITE} x`, reads: `[${SITE}] x` },
  { typed: ".", draft: `${SITE}.`, reads: `[${SITE}].` },
  { typed: ".Next", draft: `${SITE}. Next`, reads: `[${SITE}]. Next` },
  { typed: "/more", draft: `${SITE} /more`, reads: `[${SITE}] /more` },
])("keeps the address the bot receives whole when $typed is typed against it", async (row) => {
  await using screen = await composer(SITE);
  await userEvent.keyboard(row.typed);
  expect(shown(screen.editor)).toBe(row.reads);
  expect(screen.draft.value).toBe(row.draft);
});

it("still reaches the badge with Backspace when a word follows it", async () => {
  await using screen = await composer(`${SITE} word`);
  await act(async () => {
    screen.editor.commands.setTextSelection(3);
  });
  await userEvent.keyboard("{Backspace}{Backspace}");
  await vi.waitFor(() => expect(screen.draft.value).toBe(" word"));
  await userEvent.keyboard("{Control>}a{/Control}{Delete}");
  await paste(screen.editor, SITE);
  await act(async () => {
    screen.editor.commands.setTextSelection(1);
  });
  await userEvent.keyboard("see");
  expect(screen.draft.value).toBe(`see ${SITE}`);
});

it("is text again inside code", async () => {
  await using screen = await composer(SITE);
  await act(async () => {
    screen.editor.commands.setTextSelection(1);
  });
  await userEvent.keyboard("`");
  await act(async () => {
    screen.editor.commands.focus("end");
  });
  await userEvent.keyboard("`");
  expect(shown(screen.editor)).not.toContain("[");
  expect(screen.draft.value).toBe(`\`${SITE}\``);
});

it.each([
  { before: "Code `", after: "` fin", draft: `Code \`${PULL}\` fin`, reads: `Code ${PULL} fin` },
  { before: "see ", after: " ok", draft: `see ${PULL} ok`, reads: `see [${PULL}] ok` },
  { before: "(", after: "), ok.", draft: `(${PULL}), ok.`, reads: `([${PULL}]), ok.` },
  { before: "", after: ".", draft: `${PULL}.`, reads: `[${PULL}].` },
  { before: "", after: "` a", draft: `${PULL}\` a`, reads: `${PULL}\` a` },
  { before: "<", after: "> ok", draft: `<${PULL}> ok`, reads: `<${PULL}> ok` },
  // Letters, figures and signs of an address would lengthen it.
  { before: "", after: "ok", draft: `${PULL} ok`, reads: `[${PULL}] ok` },
  { before: "", after: "9", draft: `${PULL} 9`, reads: `[${PULL}] 9` },
  { before: "", after: "/files", draft: `${PULL} /files`, reads: `[${PULL}] /files` },
  { before: "", after: "-", draft: `${PULL} -`, reads: `[${PULL}] -` },
])("adds nothing to $before, a pasted address, then $after", async (row) => {
  await using screen = await composer();
  if (row.before) await userEvent.keyboard(row.before);
  await paste(screen.editor, PULL);
  expect(screen.draft.value).toBe(row.before + PULL);
  await userEvent.keyboard(row.after);
  expect(shown(screen.editor)).toBe(row.reads);
  expect(screen.draft.value).toBe(row.draft);
});

it("forms the code around an address pasted in it", async () => {
  await using screen = await composer();
  await userEvent.keyboard("Code `");
  await paste(screen.editor, PULL);
  await userEvent.keyboard("`");
  expect(screen.editor.view.dom.querySelector("code")?.textContent).toContain(PULL);
});

it("parts a pasted address only from what would lengthen it", async () => {
  await using screen = await composer("ab");
  const pasteAt = async (at: number, text: string) => {
    await act(async () => {
      screen.editor.commands.setTextSelection(at);
    });
    await paste(screen.editor, text);
  };
  await pasteAt(2, PULL);
  expect(screen.draft.value).toBe(`a ${PULL} b`);
  await act(async () => {
    screen.draft.set("");
  });
  await paste(screen.editor, "https://a.example/");
  await paste(screen.editor, PULL);
  expect(shown(screen.editor)).toBe(`[https://a.example/] [${PULL}]`);
});

it.each([
  { before: "`", after: "`" },
  // The code has formed: its backticks take no place in the document.
  { before: "a `see ", after: " x` b", at: 6 },
  { before: "`a", after: "`" },
  { before: "[", after: "] ok" },
  { before: "a [see ", after: "]" },
  { before: "<", after: "> ok" },
  { before: "(", after: ")" },
  { before: "“", after: " ”" },
])("adds nothing to an address pasted between $before and $after", async (row) => {
  const { before, after, at = before.length } = row;
  await using screen = await composer();
  await userEvent.keyboard((before + after).replaceAll("[", "[["));
  await act(async () => {
    screen.editor.commands.setTextSelection(1 + at);
  });
  await paste(screen.editor, PULL);
  expect(screen.draft.value).toBe(before + PULL + after);
});

it("mends every badge that one edit breaks", async () => {
  await using screen = await composer(`${ISSUE} ${PULL} ${SITE}`);
  await act(async () => {
    screen.editor.commands.setTextSelection(1);
  });
  await userEvent.keyboard("`");
  await act(async () => {
    screen.editor.commands.focus("end");
  });
  await userEvent.keyboard("`");
  expect(shown(screen.editor)).not.toContain("[");
  expect(screen.draft.value).toBe(`\`${ISSUE} ${PULL} ${SITE}\``);
});

it("parts every badge that one edit glues to a word", async () => {
  const value = `${PULL} a\n\n${SITE} b ${ISSUE} c`;
  await using screen = await composer(value);
  await act(async () => {
    const { doc, tr } = screen.editor.state;
    const spaces: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === "composer-link") spaces.push(pos + node.nodeSize);
    });
    for (const at of spaces.toReversed()) tr.delete(at, at + 1);
    screen.editor.view.dispatch(tr);
  });
  expect(shown(screen.editor).match(/\[/g)).toHaveLength(3);
  expect(screen.draft.value).toBe(value);
});

it("reads a badge's link from its written address", async () => {
  await using screen = await composer();
  // Without a plain text of its own, the paste is read from its HTML.
  await paste(
    screen.editor,
    "",
    `<p><span data-composer-link href="${SITE}" source="${ISSUE}"></span> and ` +
      `<span data-composer-link href="${SITE}" source="a name">a name</span></p>`,
  );
  const links = screen.editor.view.dom.querySelectorAll("a[href]");
  expect([...links].map((link) => link.getAttribute("href"))).toEqual([ISSUE]);
  expect(screen.draft.value).toBe(`${ISSUE} and a name`);
});

it.each(["```\nx\n```", "`x`"])(
  "leaves an address pasted in the code %s as text",
  async (first) => {
    await using screen = await composer(first);
    await act(async () => {
      screen.editor.commands.setTextSelection(2);
    });
    await paste(screen.editor, ISSUE);
    expect(shown(screen.editor)).not.toContain("[");
    expect(screen.draft.value).toContain(ISSUE);
  },
);

it.each([
  `see ${ISSUE}`,
  `${PULL}\n\n> ${SITE}\n\n- [ ] www.a.example/x_y_z`,
  `$x$ ${ISSUE} $y$ <${SITE}> [t](${SITE})`,
])("shows a draft put back in the composer without changing it: %j", async (value) => {
  await using screen = await composer("other");
  await act(async () => {
    screen.draft.set(value);
  });
  expect(screen.editor.view.dom.querySelectorAll(".link-badge").length).toBeGreaterThan(0);
  expect(screen.draft.changes).toBe(0);
  await userEvent.keyboard(" z");
  expect(screen.draft.value).toBe(`${value} z`);
});

it("keeps an address as text where the answer is taken literally", async () => {
  await using screen = await composer("", { literal: true });
  await paste(screen.editor, ISSUE);
  expect(shown(screen.editor)).toBe(ISSUE);
});

it("shows the badge without the writing format too", async () => {
  await using screen = await composer("", { rich: false });
  await paste(screen.editor, `**${ISSUE}** \`${SITE}\``);
  expect(shown(screen.editor)).toBe(`**[${ISSUE}]** \`${SITE}\``);
});

it("reads a link copied from a page by its address, and one with a text of its own as that", async () => {
  await using screen = await composer();
  await paste(screen.editor, ISSUE, `<a href="${ISSUE}">${ISSUE}</a>`);
  expect(screen.draft.value).toBe(ISSUE);
  expect(shown(screen.editor)).toBe(`[${ISSUE}]`);
});

it("opens its card on a click, where its address can be written back", async () => {
  await using screen = await composer(`${ISSUE} ok`);
  await userEvent.click(screen.getByRole("link", { name: /ATL-12/ }));
  await userEvent.click(page.getByRole("button", { name: "Show address" }));
  expect(shown(screen.editor)).toBe(`${ISSUE} ok`);
  expect(screen.draft.value).toBe(`${ISSUE} ok`);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(shown(screen.editor)).toBe(`[${ISSUE}] ok`);
});

it("leaves an address written back as text when writing goes on", async () => {
  await using screen = await composer(ISSUE);
  await userEvent.click(screen.getByRole("link", { name: /ATL-12/ }));
  await userEvent.click(page.getByRole("button", { name: "Show address" }));
  await userEvent.keyboard(" ok ");
  expect(shown(screen.editor)).toBe(`${ISSUE} ok `);
});

it("keeps the badge when writing goes on after its card was opened", async () => {
  await using screen = await composer(`see ${ISSUE} `);
  await userEvent.click(screen.getByRole("link", { name: /ATL-12/ }));
  await expect.element(page.getByRole("button", { name: "Show address" })).toBeVisible();
  await userEvent.keyboard("{Escape}, now");
  expect(shown(screen.editor)).toBe(`see [${ISSUE}], now `);
  expect(screen.draft.value).toBe(`see ${ISSUE}, now `);
});
