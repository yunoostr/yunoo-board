import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  CENTERED,
  placingIn,
  SPACE_IMAGE_MAX_ZOOM,
} from "@yunoo/client-runtime/space-image-placing";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

import { AppBar } from "../../components/ui/AppBar";
import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdPageActions, NdPill } from "../NdPill";
import { NdText } from "../NdText";
import { discardPicture, keptImage, keptSpaceImageAtom, type Picture } from "./space-picture";
import { SPACE_IMAGE_RADIUS } from "./SpaceImage";
import { usePickPicture } from "./usePickPicture";

/** On each side of the frame. */
const MARGIN = 24;
/** What the line under the picture takes, on a screen too low for a picture as wide as it. */
const HINT = 72;
const ZOOM_STEP = 0.25;
const TRACK = 8;
const THUMB = 15;

function ZoomSlider(props: { readonly zoom: number; readonly onZoom: (zoom: number) => void }) {
  const gt = useGT();
  const { zoom, onZoom } = props;
  const [width, setWidth] = useState(0);
  const range = SPACE_IMAGE_MAX_ZOOM - 1;
  const read = (x: number) => {
    if (width > THUMB) onZoom(1 + ((x - THUMB / 2) / (width - THUMB)) * range);
  };
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const slide = Gesture.Pan()
    .runOnJS(true)
    .minDistance(0)
    .onBegin((event) => read(event.x))
    .onUpdate((event) => read(event.x));
  const step = (icon: "minus" | "plus", by: number) => (
    <Pressable
      // The slider says the same to a screen reader.
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={() => onZoom(zoom + by)}
      className="items-center justify-center active:opacity-55"
      style={{ width: ND.touch, height: ND.touch }}
    >
      <NdIcon name={icon} size={ND.smallIcon} tintColorClassName="accent-nd-muted" />
    </Pressable>
  );
  const at = ((zoom - 1) / range) * Math.max(0, width - THUMB);
  return (
    <View className="flex-row items-center" style={{ paddingHorizontal: ND.bubbleGutter - 4 }}>
      {step("minus", -ZOOM_STEP)}
      <GestureDetector gesture={slide}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={gt({ context: "how large a picture is shown" })`Size`}
          accessibilityValue={{ text: `${Math.round(zoom * 100)} %` }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent }) =>
            onZoom(zoom + (nativeEvent.actionName === "increment" ? ZOOM_STEP : -ZOOM_STEP))
          }
          collapsable={false}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          className="flex-1 justify-center"
          style={{ height: ND.touch }}
        >
          <View className="overflow-hidden rounded-full bg-nd-fill" style={{ height: TRACK }}>
            <View className="h-full bg-nd-strong" style={{ width: at + THUMB / 2 }} />
          </View>
          <View
            className="absolute rounded-full bg-nd-strong"
            style={{ width: THUMB, height: THUMB, left: at }}
          />
        </View>
      </GestureDetector>
      {step("plus", ZOOM_STEP)}
    </View>
  );
}

/** Chooses what of a picture becomes a space's image. The form behind changes only once it is kept. */
export function PlaceSpaceImageScreen({
  route,
}: StaticScreenProps<{ readonly formId: string; readonly picture: Picture }>) {
  const gt = useGT();
  const navigation = useNavigation();
  const pick = usePickPicture();
  const [picture, setPicture] = useState(route.params.picture);
  const [placing, setPlacing] = useState(CENTERED);
  const [stage, setStage] = useState(0);
  const [busy, setBusy] = useState(false);
  const frame = Math.max(1, stage - 2 * MARGIN);
  const { moved, shownSize, zoomed } = placingIn(frame);

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const drag = Gesture.Pan()
    .runOnJS(true)
    .minDistance(0)
    .onChange(({ changeX, changeY }) =>
      setPlacing((current) => moved(picture, current, changeX, changeY)),
    );
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pinch is a gesture factory, not a React component.
  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onChange(({ scaleChange }) =>
      setPlacing((current) => zoomed(picture, current, current.zoom * scaleChange)),
    );
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Simultaneous is a gesture factory, not a React component.
  const gesture = Gesture.Simultaneous(drag, pinch);

  const change = async () => {
    setBusy(true);
    const next = await pick();
    setBusy(false);
    if (next === null) return;
    discardPicture(picture);
    setPicture(next);
    setPlacing(CENTERED);
  };

  const keep = async () => {
    setBusy(true);
    const kept = await keptImage(picture, placing, frame);
    setBusy(false);
    if (kept === null) {
      Dialog.alert(gt`This image can't be opened. Try a PNG, a JPEG or a WebP.`);
      return;
    }
    // The person may have gone back while it was cut.
    if (!navigation.isFocused()) return;
    appAtomRegistry.set(keptSpaceImageAtom(route.params.formId), kept);
    discardPicture(picture);
    navigation.goBack();
  };

  const { width, height } = shownSize(picture, placing.zoom);
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar title={gt`Place the image`} onBack={() => navigation.goBack()} />
      <View
        className="flex-1 justify-center"
        onLayout={({ nativeEvent: { layout } }) =>
          setStage(Math.max(0, Math.min(layout.width, layout.height - HINT)))
        }
      >
        <GestureDetector gesture={gesture}>
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={gt`Image to place`}
            collapsable={false}
            className="items-center justify-center self-center overflow-hidden"
            style={{ width: stage, height: stage }}
          >
            {stage === 0 ? null : (
              <>
                <Image
                  source={picture.uri}
                  contentFit="fill"
                  cachePolicy="none"
                  accessibilityIgnoresInvertColors
                  style={{
                    position: "absolute",
                    width,
                    height,
                    left: (stage - width) / 2 + placing.x,
                    top: (stage - height) / 2 + placing.y,
                  }}
                />
                {/* Its border fades what the image leaves out into the page, corners included. */}
                <View
                  pointerEvents="none"
                  className="absolute border-nd-canvas/75"
                  style={{
                    width: frame + 2 * stage,
                    height: frame + 2 * stage,
                    borderWidth: stage,
                    borderRadius: stage + frame * SPACE_IMAGE_RADIUS,
                  }}
                />
              </>
            )}
          </View>
        </GestureDetector>
        <NdText
          size="secondary"
          className="text-center text-nd-muted"
          style={{ paddingTop: 20, paddingHorizontal: ND.gutter }}
        >
          {gt`Drag it to center it.`}
        </NdText>
      </View>
      <ZoomSlider
        zoom={placing.zoom}
        onZoom={(zoom) => setPlacing((current) => zoomed(picture, current, zoom))}
      />
      <NdPageActions>
        <NdPill
          className="flex-1"
          label={gt({ context: "button, chooses another image" })`Change`}
          disabled={busy}
          onPress={() => void change()}
        />
        <NdPill
          strong
          className="flex-1"
          label={gt({ context: "button, keeps the image as it is placed" })`Keep`}
          disabled={busy || stage === 0}
          onPress={() => void keep()}
        />
      </NdPageActions>
    </View>
  );
}
