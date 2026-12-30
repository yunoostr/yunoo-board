import { type DesignElements, designChildren } from "@yunoo/client-runtime/state/design";
import { useGT } from "gt-react-native";

import { NdRow, NdSectionTitle } from "../../new-design/NdRow";
import { NdSheet } from "../../new-design/NdSheet";
import { designName } from "./design-names";
import type { DesignPlace, DesignShown } from "./DesignWebView";

/** The pages of the design, and the screens of the one that is shown. */
export function DesignPagesSheet(props: {
  readonly open: boolean;
  readonly elements: DesignElements;
  readonly shown: DesignShown | null;
  readonly onShow: (place: DesignPlace) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { shown, onShow, onClose } = props;
  const pages = designChildren(props.elements, null);
  const screens = shown?.screens ?? [];
  const show = (place: DesignPlace) => {
    onShow(place);
    onClose();
  };
  return (
    <NdSheet open={props.open} onClose={onClose}>
      {pages.length > 1 ? (
        <>
          <NdSectionTitle first>{gt({ context: "pages of a design" })`Pages`}</NdSectionTitle>
          {pages.map((page) => (
            <NdRow
              key={page.id}
              icon="doc.text"
              title={designName(page) ?? gt`Untitled`}
              selected={page.id === shown?.pageId}
              onPress={() => show({ pageId: page.id, screenId: null })}
            />
          ))}
        </>
      ) : null}
      {screens.length > 0 ? (
        <>
          <NdSectionTitle first={pages.length <= 1}>
            {gt({ context: "screens drawn in a design" })`Screens`}
          </NdSectionTitle>
          {screens.map((screen, index) => (
            <NdRow
              key={screen.id}
              icon="iphone"
              title={screen.name ?? gt`Untitled`}
              trailing={index + 1}
              selected={screen.id === shown?.screenId}
              onPress={() => show({ pageId: shown?.pageId ?? null, screenId: screen.id })}
            />
          ))}
        </>
      ) : null}
    </NdSheet>
  );
}
