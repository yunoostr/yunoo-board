import { PlugIcon } from "lucide-react";

import { cn } from "~/lib/utils";

/** What stands for a server added by hand: the icon it offers, else a plug. */
export function ServerIcon(props: { readonly icon: string | undefined; readonly large?: boolean }) {
  const large = props.large === true;
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center border bg-card",
        large ? "size-18 rounded-2xl" : "size-[34px] rounded-lg",
      )}
    >
      {props.icon === undefined ? (
        <PlugIcon aria-hidden className={large ? "size-7" : "size-4"} />
      ) : (
        <img
          src={props.icon}
          alt=""
          draggable={false}
          className={cn("rounded-sm object-contain", large ? "size-9" : "size-5")}
        />
      )}
    </span>
  );
}
