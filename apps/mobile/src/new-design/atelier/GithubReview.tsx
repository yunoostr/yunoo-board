import type { SkillGithubFile, SkillGithubPreview } from "@yunoo/contracts";
import { formatFileSize } from "@yunoo/client-runtime/reply-file-state";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { Note, SmallButton } from "./AtelierParts";

/** How many files left out are named; the rest are counted. */
const SKIPPED_SHOWN = 3;

/** A long text is read a part at a time, every part reachable. */
const PART = 20_000;

/** An address, a path or a file: read as it is written, and copied. */
export function Verbatim(props: { readonly children: string; readonly isBoxed?: boolean }) {
  return (
    <View style={{ paddingHorizontal: ND.gutter, paddingVertical: 6 }}>
      <NdText
        selectable
        size="caption"
        className={props.isBoxed ? "rounded-2xl bg-nd-bubble font-mono" : "font-mono text-nd-muted"}
        style={props.isBoxed ? { padding: 14 } : undefined}
      >
        {props.children}
      </NdText>
    </View>
  );
}

function FileText(props: { readonly text: string }) {
  const gt = useGT();
  const [parts, setParts] = useState(1);
  const total = Math.max(1, Math.ceil(props.text.length / PART));
  return (
    <>
      <Verbatim isBoxed>{props.text.slice(0, parts * PART)}</Verbatim>
      {parts >= total ? null : (
        <View className="items-start" style={{ paddingHorizontal: ND.gutter, paddingVertical: 6 }}>
          <SmallButton
            label={gt`Read on (${{ part: parts + 1 }} of ${{ total }})`}
            onPress={() => setParts(parts + 1)}
          />
        </View>
      )}
    </>
  );
}

/** What a file is, or what a bot could do with it. */
function useFileLabel() {
  const gt = useGT();
  const locale = useFormattingLocale();
  return (file: SkillGithubFile): { readonly warn: boolean; readonly text: string } => {
    if (file.change === "removed") return { warn: false, text: gt`Taken out` };
    if (file.text === null) {
      return {
        warn: true,
        text: gt`Yunoo cannot show this file: ${{ type: file.type === "" ? "?" : file.type }}, ${{ size: formatFileSize(file.size, locale) }}`,
      };
    }
    // Every alert of the file; rights and commands run by themselves are also said at the top.
    const alerts = file.signals.map((signal) => {
      switch (signal) {
        case "grants":
          return gt`Gives the bot rights`;
        case "runs-alone":
          return gt`Runs commands by itself`;
        case "unknown-setting":
          return gt`Settings Yunoo does not know: ${{ names: file.settings.join(", ") }}`;
        case "odd-header":
          return gt`Unusual header`;
        case "hidden":
          return gt`Contains hidden characters`;
        case "lookalike":
          return gt`Letters that pass for others`;
        case "code-letters":
          return gt`Unusual letters in code`;
        case "script":
          return gt`A script the bot could run`;
        case "commands":
          return gt`Commands for the bot to run`;
      }
    });
    if (alerts.length > 0) return { warn: true, text: alerts.join(" · ") };
    return {
      warn: false,
      text:
        file.addresses.length > 0
          ? gt`Names ${{ hosts: file.addresses.join(", ") }}`
          : file.path === "SKILL.md"
            ? gt`The instructions`
            : gt`A file the bot reads`,
    };
  };
}

/**
 * A skill's files as read from GitHub: each one readable, or said that it cannot be, and what a
 * bot could do with it said in plain words. Nothing here says a skill is safe.
 */
export function GithubReview(props: { readonly preview: SkillGithubPreview }) {
  const gt = useGT();
  const labelOf = useFileLabel();
  const [open, setOpen] = useState<string | null>(null);
  const { preview } = props;
  const { skipped } = preview;
  const withSignal = (signal: "grants" | "runs-alone") =>
    preview.files.filter((file) => file.signals.includes(signal)).map((file) => file.path);
  const grants = withSignal("grants");
  const runsAlone = withSignal("runs-alone");
  // Exact: owner, repository, folder and commit.
  const folder = preview.path === "" ? "" : `/${preview.path}`;
  const source = `github.com/${preview.owner}/${preview.repo}${folder} @ ${preview.commit}`;
  return (
    <>
      <Verbatim>{source}</Verbatim>
      {grants.length === 0 ? null : (
        <Note tone="warning">{gt`${{ label: gt`Gives the bot rights` }}: ${{ value: grants.join(", ") }}`}</Note>
      )}
      {runsAlone.length === 0 ? null : (
        <Note tone="warning">{gt`${{ label: gt`Runs commands by itself` }}: ${{ value: runsAlone.join(", ") }}`}</Note>
      )}
      <Note>{gt`Read each file: Yunoo cannot tell whether a skill is safe.`}</Note>
      {preview.files.map((file) => {
        const label = labelOf(file);
        const isOpen = open === file.path;
        const change =
          file.change === "added" ? gt`New` : file.change === "changed" ? gt`Changed` : null;
        return (
          <View key={file.path}>
            <NdRow
              icon="doc.text"
              title={file.path}
              subtitle={
                <NdText
                  size="secondary"
                  className={label.warn ? "mt-px text-nd-attention" : "mt-px text-nd-muted"}
                >
                  {change === null ? label.text : `${change} · ${label.text}`}
                </NdText>
              }
              {...(file.text === null
                ? {}
                : {
                    trailing: (
                      <NdIcon
                        name={isOpen ? "chevron.up" : "chevron.down"}
                        size={ND.smallIcon}
                        tintColorClassName="accent-nd-faint"
                      />
                    ),
                    selected: isOpen,
                    onPress: () => setOpen(isOpen ? null : file.path),
                  })}
            />
            {isOpen && file.text !== null ? <FileText text={file.text} /> : null}
          </View>
        );
      })}
      {skipped.length === 0 ? null : (
        <Note>
          {skipped.length <= SKIPPED_SHOWN
            ? gt`Hidden files not copied, which the skill may need: ${{ files: skipped.join(", ") }}`
            : gt`Hidden files not copied, which the skill may need: ${{ files: skipped.slice(0, SKIPPED_SHOWN).join(", ") }} and ${{ count: skipped.length - SKIPPED_SHOWN }} others`}
        </Note>
      )}
    </>
  );
}
