import { T } from "gt-react";

import type { ServerState } from "./useAtelierServers";

export function ServerStateText(props: { readonly state: ServerState }) {
  switch (props.state) {
    case "off":
      return <T context="MCP server status">Turned off</T>;
    case "command":
      return <T context="a server that is a command">Runs on the computer</T>;
    case "checking":
      return <T context="a server">Checking…</T>;
    case "unchecked":
      return <T context="a server">Not checked</T>;
    case "unreachable":
      return <T context="a server">Does not answer</T>;
    case "sign-in":
      return <T context="a server">Sign-in needed</T>;
    case "ready":
      return <T context="a server">Answers</T>;
  }
}
