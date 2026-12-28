import { type JSONContent, Extension, Node } from "@tiptap/core";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  type AutomationReference,
  type AutomationStep,
  type AutomationTrigger,
  type AutomationValue,
  isAutomationReferencePart,
  isAutomationTextPart,
} from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { BracesIcon, SearchIcon, TriangleAlertIcon } from "lucide-react";
import { createContext, type ElementType, type ReactNode, use, useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { callInfoName, callPaths } from "./automationCall.logic";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SelectButton } from "../ui/select";

/**
 * The names of what steps give, by path: a path means the same whichever step gives it, except
 * what a bot answers, which its own step names.
 */
export function useInfoNames() {
  const gt = useGT();
  const names = new Map<string, string>([
    ["title", gt`Title`],
    ["body", gt`Description`],
    ["description", gt`Description`],
    ["displayKey", gt`Identifier`],
    ["url", gt`Link`],
    ["author.login", gt`Author`],
    ["labels.name", gt`Labels`],
    ["state.name", gt`State`],
    ["assignees.login", gt`Assignees`],
    ["headBranch", gt`Branch`],
    ["value", gt`What it returned`],
    ["scheduledAt", gt`Planned time`],
    ["late", gt({ context: "an automation's run" })`Started late`],
    ["startedBy", gt({ context: "an automation's run, before a name" })`Started by`],
    ["startedAt", gt({ context: "an automation's run" })`Start time`],
  ]);
  return (path: ReadonlyArray<string>, of?: AutomationTrigger | AutomationStep | null) => {
    if (path[0] === "answers") {
      const [, key = "", ...deeper] = path;
      const asked =
        of?.type === "bot" ? of.answers?.find((answer) => answer.key === key) : undefined;
      // Of an answer no longer asked for, the key the app made says nothing.
      if (deeper.length === 0 && (asked !== undefined || /^answer_[0-9a-f]{12}$/.test(key))) {
        return asked?.label || gt`An answer`;
      }
      return path.join(".");
    }
    // Only a call has a query, or something in its body: still so once another start is chosen.
    const isOfCall =
      path[0] === "query" || (path[0] === "body" && (of?.type === "webhook" || path.length > 1));
    if (isOfCall) {
      return path.length > 1 ? callInfoName(path.slice(1)) : gt`What it sent`;
    }
    // One it does not know is told whole: its last word alone would name another.
    return names.get(path.join(".")) ?? path.join(".");
  };
}

const ISSUE = ["title", "displayKey", "url", "author.login", "labels.name", "state.name"];
const PULL_REQUEST = ["title", "url", "author.login", "labels.name", "headBranch"];

/** What a trigger or a step gives the steps after it, as paths into what it produced. */
export const infoPaths = (
  of: AutomationTrigger | AutomationStep | null,
  /** What it gave the last time, or its example: a call gives what its service puts in it. */
  given?: Schema.Json,
): ReadonlyArray<ReadonlyArray<string>> => {
  if (of?.type === "webhook") return callPaths(given);
  const paths = (() => {
    switch (of?.type) {
      case "issueOpened":
      case "issueChanged":
        return [...ISSUE, "body"];
      case "pullRequestOpened":
        return [...PULL_REQUEST, "body"];
      case "issue":
        return of.action === "read" ? [...ISSUE, "body"] : of.action === "create" ? ["url"] : [];
      case "pullRequest":
        return of.action === "read" ? [...PULL_REQUEST, "body"] : [];
      case "workflow":
        return ["value"];
      case "bot":
        return (of.answers ?? [])
          .filter((answer) => answer.label.trim() !== "")
          .map((answer) => `answers.${answer.key}`);
      default:
        return [];
    }
  })();
  return paths.map((path) => path.split("."));
};

/** What `path` names in `value`; through a list, what it names in each item. As a run reads it. */
const lookup = (
  value: Schema.Json | undefined,
  path: ReadonlyArray<string>,
): Schema.Json | undefined => {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const found = lookup(item, path);
      return found === undefined ? [] : [found];
    });
  }
  if (typeof value !== "object" || value === null) return undefined;
  return lookup(Object.entries(value).find(([name]) => name === key)?.[1], rest);
};

export type Results = Readonly<Record<string, Schema.Json>>;

/** What an info was on the last run, as the run would have written it; null when unknown. */
export const exampleOf = (
  results: Results | undefined,
  reference: AutomationReference,
): string | null => {
  const found = lookup(results?.[reference.step], reference.path);
  if (found === undefined || found === null) return null;
  if (typeof found === "string") return found;
  if (Array.isArray(found) && found.every((item) => typeof item !== "object" || item === null)) {
    return found.map(String).join(", ");
  }
  return typeof found === "object" ? JSON.stringify(found) : String(found);
};

/** A setting as the run wrote it, with what the steps before it gave. */
export const written = (value: AutomationValue | undefined, results: Results) =>
  (value ?? [])
    .map((each) => (isAutomationTextPart(each) ? each.text : (exampleOf(results, each.ref) ?? "")))
    .join("");

/** The address of what a step acts on, as the run read it. */
export const addressOf = (step: AutomationStep, results: Results): string | undefined =>
  step.type === "issue"
    ? written(step.issue, results).trim()
    : step.type === "pullRequest"
      ? written(step.pullRequest, results).trim()
      : undefined;

/** How an inserted info shows: its step's logo or icon and its name, flagged once it is lost. */
export interface InfoChipLook {
  readonly label: string;
  readonly Icon: ElementType<{ className?: string }>;
  /** Its step is gone, or no longer runs before on every path. */
  readonly lost: boolean;
  /** What starts the automation never gives it. */
  readonly empty?: boolean;
}

export function InfoChip(props: InfoChipLook) {
  const gt = useGT();
  const flagged = props.lost || props.empty === true;
  return (
    <span
      className={cn(
        "mx-0.5 inline-flex items-center gap-1 rounded-md border px-1.5 align-baseline text-xs leading-snug",
        flagged
          ? "border-warning/60 bg-warning/10 text-warning-foreground"
          : "border-border bg-muted/60",
      )}
    >
      {flagged ? (
        <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
      ) : (
        <props.Icon className="size-3 shrink-0" />
      )}
      {props.label}
      {props.lost ? (
        <span className="sr-only">{gt`(its step is gone)`}</span>
      ) : props.empty ? (
        <span className="sr-only">{gt`(it will be empty)`}</span>
      ) : null}
    </span>
  );
}

/** How the field draws a reference; the panel knows the graph it comes from. */
export const InfoLooks = createContext<(reference: AutomationReference) => InfoChipLook>(
  (reference) => ({ label: reference.path.join("."), Icon: "span", lost: false }),
);

const isPath = Schema.is(Schema.Array(Schema.String));
const pathOf = (path: NodeViewProps["node"]["attrs"][string]): ReadonlyArray<string> =>
  isPath(path) ? path : [];

/** The path as a copied info carries it: a name a service chose may hold any character. */
const CopiedPath = Schema.fromJsonString(Schema.Array(Schema.String));
const readCopiedPath = Schema.decodeUnknownOption(CopiedPath);
const writeCopiedPath = Schema.encodeSync(CopiedPath);

function InfoNodeView(props: NodeViewProps) {
  const lookOf = use(InfoLooks);
  const look = lookOf({ step: String(props.node.attrs.step), path: pathOf(props.node.attrs.path) });
  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      <InfoChip {...look} />
    </NodeViewWrapper>
  );
}

const INFO = "automationInfo";

const InfoNode = Node.create({
  name: INFO,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      step: { default: "" },
      path: {
        default: [],
        parseHTML: (element) =>
          Option.getOrElse(readCopiedPath(element.getAttribute("data-path")), () => []),
        renderHTML: (attributes) => ({ "data-path": writeCopiedPath(pathOf(attributes.path)) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-automation-info]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-automation-info": "", ...HTMLAttributes }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(InfoNodeView);
  },
});

const OneLine = Extension.create({
  name: "automationOneLine",
  addKeyboardShortcuts: () => ({ Enter: () => true }),
});

const textOnly = StarterKit.configure({
  blockquote: false,
  bold: false,
  bulletList: false,
  code: false,
  codeBlock: false,
  dropcursor: false,
  gapcursor: false,
  hardBreak: false,
  heading: false,
  horizontalRule: false,
  italic: false,
  link: false,
  listItem: false,
  listKeymap: false,
  orderedList: false,
  strike: false,
  trailingNode: false,
  underline: false,
});
const MULTILINE = [textOnly, InfoNode];
const SINGLE_LINE = [textOnly, InfoNode, OneLine];

/** A value as the editor's document: one paragraph per line, an info as a chip. */
const toDocument = (value: AutomationValue): JSONContent => {
  const lines: Array<Array<JSONContent>> = [[]];
  for (const part of value) {
    if (isAutomationReferencePart(part)) {
      lines.at(-1)?.push({ type: INFO, attrs: { step: part.ref.step, path: [...part.ref.path] } });
    } else if (isAutomationTextPart(part)) {
      part.text.split("\n").forEach((line, index) => {
        if (index > 0) lines.push([]);
        if (line !== "") lines.at(-1)?.push({ type: "text", text: line });
      });
    }
  }
  return {
    type: "doc",
    content: lines.map((content) => ({
      type: "paragraph",
      ...(content.length === 0 ? {} : { content }),
    })),
  };
};

const toValue = (document: JSONContent): AutomationValue => {
  const parts: Array<AutomationValue[number]> = [];
  const add = (text: string) => {
    const last = parts.at(-1);
    if (last !== undefined && isAutomationTextPart(last))
      parts[parts.length - 1] = { text: last.text + text };
    else if (text !== "") parts.push({ text });
  };
  (document.content ?? []).forEach((line, index) => {
    if (index > 0) add("\n");
    for (const node of line.content ?? []) {
      if (node.type === "text") add(node.text ?? "");
      else if (node.type === INFO) {
        parts.push({ ref: { step: String(node.attrs?.step), path: pathOf(node.attrs?.path) } });
      }
    }
  });
  return parts.every((part) => isAutomationTextPart(part) && part.text.trim() === "") ? [] : parts;
};

const sameValue = (left: AutomationValue, right: AutomationValue) =>
  JSON.stringify(toValue(toDocument(left))) === JSON.stringify(toValue(toDocument(right)));

/**
 * An earlier step and what it gives, each with what it was on the last run. A call that starts the
 * automation gives nothing known before one is kept as the example.
 */
export interface InfoGroup {
  readonly step: string;
  readonly name: string;
  readonly Icon: ElementType<{ className?: string }>;
  readonly infos: ReadonlyArray<{
    readonly path: ReadonlyArray<string>;
    readonly label: string;
    readonly example: string | null;
    /** A yes or no: a rule compares it, a text has no word for it. */
    readonly yesNo?: boolean;
  }>;
}

/** The list of what earlier steps give, searched by name; a choice puts it in. */
export function InfoPicker(props: {
  readonly groups: ReadonlyArray<InfoGroup>;
  readonly label: string;
  /** What it shows as a choice already made, as a select does; absent, an "Insert" button. */
  readonly chosen?: ReactNode;
  readonly onPick: (reference: AutomationReference) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const callToCome = props.groups.some((group) => group.infos.length === 0);
  const words = query.trim().toLocaleLowerCase();
  const groups = props.groups
    .map((group) => ({
      ...group,
      infos: group.infos.filter(
        (info) =>
          info.label.toLocaleLowerCase().includes(words) ||
          group.name.toLocaleLowerCase().includes(words),
      ),
    }))
    .filter((group) => group.infos.length > 0);
  const examples = props.groups.some((group) => group.infos.some((info) => info.example !== null));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {props.chosen === undefined ? (
        <PopoverTrigger render={<Button variant="outline" size="xs" className="self-start" />}>
          <BracesIcon />
          {props.label}
        </PopoverTrigger>
      ) : (
        <PopoverTrigger render={<SelectButton aria-label={props.label} />}>
          {props.chosen}
        </PopoverTrigger>
      )}
      <PopoverPopup align="start" className="w-96">
        <label className="mb-1 flex items-center gap-2 rounded-md bg-muted/50 px-2 py-1.5">
          <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={gt`Search`}
            aria-label={gt`Search an info`}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
        </label>
        <div className="flex max-h-80 flex-col overflow-y-auto">
          {groups.map((group) => (
            <div
              key={group.step}
              role="group"
              aria-label={group.name}
              className="flex flex-col py-1"
            >
              <div className="flex items-center gap-2 px-2 pb-1 text-xs text-muted-foreground">
                <group.Icon className="size-3.5 shrink-0" />
                <span className="truncate">{group.name}</span>
              </div>
              {group.infos.map((info) => (
                <button
                  key={info.path.join(".")}
                  type="button"
                  className="flex items-baseline gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                  onClick={() => {
                    setOpen(false);
                    setQuery("");
                    props.onPick({ step: group.step, path: info.path });
                  }}
                >
                  <span className="w-32 shrink-0">{info.label}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {info.example ?? ""}
                  </span>
                </button>
              ))}
            </div>
          ))}
          {groups.length > 0 || (callToCome && words === "") ? null : (
            <p className="px-2 py-2 text-sm text-muted-foreground">
              {props.groups.length === 0
                ? gt`No step before this one gives an info.`
                : gt`No info matches.`}
            </p>
          )}
        </div>
        {callToCome ? (
          <p className="px-2 py-2 text-sm text-muted-foreground">
            {gt`Keep a call as the example, in the settings of what starts it: what it brings shows here.`}
          </p>
        ) : null}
        {examples ? (
          <p className="border-t px-2 pt-2 text-xs text-muted-foreground">
            {gt`Examples taken from the last time.`}
          </p>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

/** Text with infos of earlier steps in it, each a chip: nothing to type but the text. */
export function ValueEditor(props: {
  readonly label: string;
  readonly value: AutomationValue | undefined;
  readonly multiline?: boolean;
  /** An example of what to write, shown while it is empty. */
  readonly placeholder?: string;
  /** Shown and not typed in: a disabled fieldset does not reach an editor. Read when it opens. */
  readonly readOnly?: boolean;
  readonly groups: ReadonlyArray<InfoGroup>;
  readonly onChange: (value: AutomationValue) => void;
}) {
  const gt = useGT();
  const value = props.value ?? [];
  const editor = useEditor({
    extensions: props.multiline ? MULTILINE : SINGLE_LINE,
    content: toDocument(value),
    editable: props.readOnly !== true,
    enablePasteRules: false,
    enableInputRules: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": props.label,
        ...(props.multiline ? { "aria-multiline": "true" } : {}),
        ...(props.readOnly ? { "aria-disabled": "true" } : {}),
        ...(props.placeholder === undefined ? {} : { "aria-placeholder": props.placeholder }),
        class: cn(
          "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_p]:m-0",
          props.multiline && "min-h-24",
          props.readOnly && "opacity-64",
        ),
      },
    },
  });
  const onChange = props.onChange;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the editor's own changes go up as a value
  useEffect(() => {
    if (editor === null) return;
    const changed = () => onChange(toValue(editor.getJSON()));
    editor.on("update", changed);
    return () => {
      editor.off("update", changed);
    };
  }, [editor, onChange]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a value changed elsewhere, by an undo, is drawn again
  useEffect(() => {
    if (editor === null || sameValue(toValue(editor.getJSON()), value)) return;
    editor.commands.setContent(toDocument(value), { emitUpdate: false });
  });
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{props.label}</span>
      <div className="relative">
        <EditorContent editor={editor} />
        {props.placeholder === undefined || value.length > 0 ? null : (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-3 top-2 truncate text-sm text-muted-foreground/70"
          >
            {props.placeholder}
          </span>
        )}
      </div>
      <InfoPicker
        groups={props.groups}
        label={gt`Insert an info`}
        onPick={(reference) =>
          editor
            ?.chain()
            .focus()
            .insertContent({
              type: INFO,
              attrs: { step: reference.step, path: [...reference.path] },
            })
            .run()
        }
      />
    </div>
  );
}
