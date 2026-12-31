import { useNewDesignTextStyle } from "../NdText";

const MAX_LINES = 5;
/** The room around the text of the field, which stands in a line as tall as a button. */
const FIELD_PADDING = 10;

/** The field of an answer in a card: one line as tall as its button, up to five. */
export function useAnswerFieldStyle() {
  const { fontSize = 17, lineHeight = 23 } = useNewDesignTextStyle("body");
  return {
    fontSize,
    lineHeight,
    minHeight: lineHeight + FIELD_PADDING * 2,
    maxHeight: lineHeight * MAX_LINES + FIELD_PADDING * 2,
    paddingTop: FIELD_PADDING,
    paddingBottom: FIELD_PADDING,
    paddingLeft: 0,
    paddingRight: 0,
  };
}
