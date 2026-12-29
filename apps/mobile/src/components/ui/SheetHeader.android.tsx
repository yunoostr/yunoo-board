import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "./AppBar";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { Button } from "./Button";
import { IconButton } from "./IconButton";
import type { SheetCloseButtonProps, SheetHeaderProps } from "./SheetHeader.types";

export function SheetCloseButton(props: SheetCloseButtonProps) {
  const gt = useGT();
  return (
    <IconButton
      icon="xmark"
      accessibilityLabel={props.accessibilityLabel ?? (props.onCancel ? gt`Cancel` : gt`Close`)}
      disabled={props.disabled}
      tintColorClassName="accent-header-foreground"
      onPress={props.onCancel ?? props.onClose}
    />
  );
}

export function SheetHeader(props: SheetHeaderProps) {
  const confirmation = props.confirm;
  const trailing =
    props.trailing || props.textAction || confirmation ? (
      <View className="flex-row items-center gap-2">
        {props.textAction ? <Button tone="text" {...props.textAction} /> : null}
        {props.trailing}
        {confirmation ? (
          <Button
            label={confirmation.label}
            tone="text"
            loading={confirmation.loading}
            disabled={confirmation.disabled}
            onPress={confirmation.onPress}
          />
        ) : null}
      </View>
    ) : undefined;

  return (
    <>
      {props.dismissDisabled === undefined ? null : (
        // A sheet that can't be closed with its button can't be swiped away either.
        <NativeStackScreenOptions options={{ gestureEnabled: !props.dismissDisabled }} />
      )}
      <AppBar
        embedded
        sheet={props.presentation === "inline"}
        title={props.title}
        subtitle={props.subtitle}
        actions={props.actions}
        menus={props.menus}
        leading={
          props.dismissText === undefined ? (
            <SheetCloseButton
              {...(props.onCancel ? { onCancel: props.onCancel } : { onClose: props.onClose })}
              accessibilityLabel={props.accessibilityLabel}
              disabled={props.dismissDisabled}
            />
          ) : (
            <Button
              label={props.dismissText}
              tone="text"
              disabled={props.dismissDisabled}
              onPress={props.onCancel ?? props.onClose}
            />
          )
        }
        trailing={trailing}
        hideBottomBorder
      />
    </>
  );
}
