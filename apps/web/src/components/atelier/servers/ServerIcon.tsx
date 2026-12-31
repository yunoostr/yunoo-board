import { PlugIcon } from "~/icons";

/** What stands for a server added by hand: the icon it offers, else a plug. */
export function ServerIcon(props: { readonly icon: string | undefined }) {
  return (
    <span className="flex size-[34px] shrink-0 items-center justify-center rounded-lg border bg-card">
      {props.icon === undefined ? (
        <PlugIcon aria-hidden className="size-4" />
      ) : (
        <img
          src={props.icon}
          alt=""
          draggable={false}
          className="size-5 rounded-sm object-contain"
        />
      )}
    </span>
  );
}
