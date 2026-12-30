/** The app's rules that `DesignShape` counts on, for where the app's styles are not: an export, a phone. */
export const DRAWING_RULES = [
  "*{box-sizing:border-box;margin:0;padding:0;border:0 solid}",
  "svg{display:block}",
  ".absolute{position:absolute}",
  ".inset-0{inset:0}",
  ".top-0{top:0}",
  ".left-0{left:0}",
  ".grid{display:grid}",
  ".h-full{height:100%}",
  ".size-full{width:100%;height:100%}",
  ".size-0{width:0;height:0}",
  ".overflow-visible{overflow:visible}",
].join("");
