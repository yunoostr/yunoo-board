import readme from "../../docs/user/README.md?raw";
import { readIndex } from "./sections.ts";

export const sections = readIndex(readme);
/** "/docs", in front of every address of the site. */
export const base = import.meta.env.BASE_URL.replace(/\/$/, "");
/** "/docs/bots/" is the route "/bots". */
export const routeOf = (url: URL) => url.pathname.slice(base.length).replace(/\/$/, "") || "/";
