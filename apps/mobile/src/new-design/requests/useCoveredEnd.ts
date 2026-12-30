import { KeyboardController, useKeyboardHandler } from "react-native-keyboard-controller";
import { type SharedValue, useSharedValue } from "react-native-reanimated";

/**
 * How much of the end of the conversation is covered: by what stands over it, and by the keyboard
 * under that. While the keyboard moves it counts at its tallest, so that nothing behind it is ever
 * taken for something on screen.
 */
export function useCoveredEnd(
  bottomInset: SharedValue<number>,
  /** The part of the keyboard that `bottomInset` already counts. */
  keyboardOffset: number,
): Pick<SharedValue<number>, "get"> {
  const keyboard = useSharedValue(KeyboardController.state().height);
  useKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";
        keyboard.set(Math.max(keyboard.get(), event.height));
      },
      onInteractive: (event) => {
        "worklet";
        keyboard.set(Math.max(keyboard.get(), event.height));
      },
      onEnd: (event) => {
        "worklet";
        keyboard.set(event.height);
      },
    },
    [keyboard],
  );
  return { get: () => bottomInset.get() + Math.max(0, keyboard.get() - keyboardOffset) };
}
