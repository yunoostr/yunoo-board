import type { ApprovalTextPart } from "@yunoo/client-runtime/state/thread-requests";
import { memo, useLayoutEffect, useState } from "react";
import { View } from "react-native";

import { NdText } from "../NdText";
import { exactBlocks, type ExactRow } from "./exactLines";

function Piece({ part }: { readonly part: ApprovalTextPart }) {
  return (
    <NdText
      size="secondary"
      className={part.named ? "bg-nd-attention font-mono text-black" : "font-mono"}
    >
      {part.text}
    </NdText>
  );
}

function RowText({ row }: { readonly row: ExactRow }) {
  if (!row.whole) {
    return (
      <NdText size="secondary" className="min-w-0 flex-1 font-mono">
        {row.parts.length === 0 ? " " : null}
        {row.parts.map((part, index) =>
          part.named ? (
            // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
            <NdText key={index} size="secondary" className="font-mono text-nd-attention">
              {part.text}
            </NdText>
          ) : (
            part.text
          ),
        )}
      </NdText>
    );
  }
  return (
    <View className="min-w-0 flex-1 flex-row flex-wrap">
      {/* An empty line of the text is a line too. */}
      {row.parts.length === 0 ? <Piece part={{ text: " " }} /> : null}
      {row.parts.map((part, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- pieces never reorder and two may read alike
        <Piece key={index} part={part} />
      ))}
    </View>
  );
}

const Block = memo(function Block(props: {
  readonly rows: ReadonlyArray<ExactRow>;
  readonly numbered: boolean;
  readonly index: number;
  readonly onDrawn: (index: number) => void;
}) {
  const { index, numbered, onDrawn } = props;
  return (
    <View className="gap-1.5" onLayout={() => onDrawn(index)}>
      {props.rows.map((row, at) => {
        const said = row.parts.map(({ text }) => text).join("");
        return (
          <View
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two may read alike
            key={at}
            accessible
            accessibilityLabel={numbered && row.number !== null ? `${row.number}. ${said}` : said}
            className="flex-row"
          >
            {numbered ? (
              <NdText
                size="secondary"
                className="shrink-0 pr-2.5 font-mono text-nd-muted"
                style={{ minWidth: 28 }}
              >
                {row.number ?? ""}
              </NdText>
            ) : null}
            <RowText row={row} />
          </View>
        );
      })}
    </View>
  );
});

/**
 * The text a request lets through, whole and as it is: every line, numbered in the order it runs.
 * A row only ends between two words, or after a « / » in a long path. A long text is drawn block
 * after block, and counts as read only once the last one is there. Mount it anew with each text.
 */
export function ExactText(props: {
  readonly text: string;
  /** Called while some of it is not drawn; what it returns, once all of it is. */
  readonly onDrawing: () => () => void;
}) {
  const { onDrawing } = props;
  const blocks = exactBlocks(props.text);
  const [drawn, setDrawn] = useState(0);
  const complete = drawn >= blocks.length;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds the reading while native blocks are missing, and lets go on unmount
  useLayoutEffect(() => (complete ? undefined : onDrawing()), [complete, onDrawing]);
  const onDrawn = (index: number) => setDrawn((count) => Math.max(count, index + 1));
  const numbered = blocks.some((rows) => rows.some(({ number }) => number !== null && number > 1));
  return (
    <View className="gap-1.5">
      {blocks.slice(0, drawn + 1).map((rows, index) => (
        <Block
          // oxlint-disable-next-line react/no-array-index-key -- blocks never reorder
          key={index}
          rows={rows}
          numbered={numbered}
          index={index}
          onDrawn={onDrawn}
        />
      ))}
    </View>
  );
}
