import { T, useGT, useLocale } from "gt-react";
import type { ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";

interface ConfirmProps {
  readonly open: boolean;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

function ConfirmDialog(
  props: ConfirmProps & {
    readonly title: string;
    readonly action: string;
    readonly children: ReactNode;
  },
) {
  return (
    <AlertDialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onCancel();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription render={<div className="grid gap-2" />}>
            {props.children}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter variant="bare">
          <AlertDialogClose render={<Button variant="ghost" disabled={props.busy} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button variant="destructive" disabled={props.busy} onClick={props.onConfirm}>
            {props.action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

export function DeleteSecretDialog({
  name,
  ...props
}: ConfirmProps & { /** The key's. */ readonly name: string }) {
  const gt = useGT();
  return (
    <ConfirmDialog {...props} title={gt`Delete ${{ name }}?`} action={gt`Delete key`}>
      <p>
        <T>
          Bots stop getting this key, and background work that uses it stops. To cut the key for
          good, change it at the service too.
        </T>
      </p>
    </ConfirmDialog>
  );
}

/** Bots lose the key, or its name changes for bots that keep it. */
export function RemoveAccessDialog({
  name,
  losing,
  renamed,
  ...props
}: ConfirmProps & {
  readonly name: string;
  readonly losing: ReadonlyArray<string>;
  readonly renamed: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const list = (names: ReadonlyArray<string>) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
  const onlyRenames = losing.length === 0;
  return (
    <ConfirmDialog
      {...props}
      title={
        onlyRenames ? gt`Rename ${{ name }}?` : gt`Remove access for ${{ bots: list(losing) }}?`
      }
      action={onlyRenames ? gt`Rename` : gt`Remove access`}
    >
      {onlyRenames ? null : (
        <p>
          <T>
            Background work that uses this key stops. A bot may have kept it: to cut it for good,
            change it at the service too.
          </T>
        </p>
      )}
      {renamed.length === 0 ? null : (
        <p>
          {gt`The key no longer reaches ${{ bots: list(renamed) }} as ${{ name }}, and background work that uses it stops.`}
        </p>
      )}
    </ConfirmDialog>
  );
}
