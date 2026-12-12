import type { ImgHTMLAttributes } from "react";

import yunooMarkSmall from "../assets/yunoo-mark-small.svg";

export function YunooMark(props: ImgHTMLAttributes<HTMLImageElement>) {
  return <img alt="" {...props} src={yunooMarkSmall} />;
}
