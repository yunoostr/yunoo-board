import { useGT } from "gt-react-native";
import type { ComponentProps } from "react";
import { FloatingActionButton } from "./ui/FloatingActionButton.android";
import type { NewThreadButton as SharedNewThreadButton } from "./NewThreadButton.shared";

export function NewThreadButton(props: ComponentProps<typeof SharedNewThreadButton>) {
  const gt = useGT();
  return (
    <FloatingActionButton
      {...props}
      icon="square.and.pencil"
      label={gt`New thread`}
      tone="primary"
      variant={props.extended ? "extended" : "large"}
    />
  );
}
