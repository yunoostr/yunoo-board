import { useNavigation, usePreventRemove } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useRef } from "react";

import * as Dialog from "../../components/ui/Dialog";

/**
 * Asks before a sheet closes over unsaved changes, and keeps it open while it saves. Returns how
 * to close it without asking, once there is nothing to lose.
 */
export function useDiscardGuard(props: {
  readonly dirty: boolean;
  readonly busy: boolean;
  readonly title: string;
  readonly message: string;
}): () => void {
  const gt = useGT();
  const navigation = useNavigation();
  const leaving = useRef(false);
  usePreventRemove(props.dirty || props.busy, ({ data }) => {
    if (leaving.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (props.busy) return;
    Dialog.confirm({
      title: props.title,
      message: props.message,
      cancelText: gt`Keep editing`,
      confirmText: gt`Discard`,
      destructive: true,
      onConfirm: () => {
        leaving.current = true;
        navigation.dispatch(data.action);
      },
    });
  });
  return () => {
    leaving.current = true;
    navigation.goBack();
  };
}
