import { Extension, getSchema, mergeAttributes, Node } from "@tiptap/core";
import { Paragraph } from "@tiptap/extension-paragraph";
import { fileDisplayName } from "@yunoo/shared/path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { ComposerCodeBlockExtension } from "~/composer-rich-text-doc";
import {
  ComposerRichWritingExtensions,
  ComposerStarterKit,
  ComposerUndoGroupingExtension,
} from "~/composer-rich-writing";
import { ComposerTextDirectionExtension } from "~/composer-text-direction";
import { INFO, PAGE_LINK } from "./briefDocument";

const isPath = Schema.is(Schema.Array(Schema.String));
type NodeAttribute = Parameters<typeof isPath>[0];
export const pathOf = (path: NodeAttribute): ReadonlyArray<string> => (isPath(path) ? path : []);

/** The path as a copied info carries it: a name a service chose may hold any character. */
const CopiedPath = Schema.fromJsonString(Schema.Array(Schema.String));
const readCopiedPath = Schema.decodeUnknownOption(CopiedPath);
const writeCopiedPath = Schema.encodeSync(CopiedPath);

/** What an earlier step gives, in a text. */
export const InfoNode = Node.create({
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
});

/** A badge drawn by the page's style alone: a long brief holds many. */
const badgeNode = (
  name: string,
  kind: "skill" | "file" | "page",
  attributes: ReadonlyArray<string>,
  labelOf: (attrs: Readonly<Record<string, NodeAttribute>>) => string,
) =>
  Node.create({
    name,
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    addAttributes: () =>
      Object.fromEntries(attributes.map((each) => [each, { default: "", rendered: false }])),
    renderHTML: ({ node, HTMLAttributes }) => [
      "span",
      mergeAttributes(HTMLAttributes, { class: "brief-badge", "data-badge": kind }),
      ["span", {}, labelOf(node.attrs)],
    ],
  });

const SkillNode = badgeNode("composer-skill", "skill", ["skillName"], (attrs) =>
  String(attrs.skillName),
);
const FileNode = badgeNode("composer-mention", "file", ["path", "source"], (attrs) =>
  fileDisplayName(String(attrs.path)),
);
const PageNode = badgeNode(PAGE_LINK, "page", ["label", "url", "source"], (attrs) =>
  String(attrs.label),
);

/** The line breaks before a block, when they are not those the format puts there. */
const Gap = Extension.create({
  name: "automationGap",
  addGlobalAttributes: () => [
    {
      types: [
        "paragraph",
        "heading",
        "codeBlock",
        "blockquote",
        "bulletList",
        "orderedList",
        "taskList",
        "horizontalRule",
      ],
      attributes: { gap: { default: null, rendered: false, keepOnSplit: false } },
    },
  ],
});

/** What a brief is written with: the composer's format, and the badges of an automation. */
export const BRIEF_WRITING = [
  ComposerStarterKit,
  Paragraph.extend({ selectable: false }),
  ComposerUndoGroupingExtension,
  ComposerTextDirectionExtension,
  ...ComposerRichWritingExtensions,
  SkillNode,
  FileNode,
  PageNode,
  Gap,
];

/** The brief's document without a page to show it. */
export const briefSchema = () =>
  getSchema([...BRIEF_WRITING, ComposerCodeBlockExtension, InfoNode]);
