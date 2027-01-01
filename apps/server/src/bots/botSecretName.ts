import {
  BotSecretNameInvalidError,
  BotSecretNameReservedError,
  ProviderInstanceEnvironmentVariableName,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { isSignInVariable } from "../protect/botReadiness.ts";

const isVariableName = Schema.is(ProviderInstanceEnvironmentVariableName);

/** What a system, a shell or a language reads to find or load programs, and Yunoo's own. */
const SYSTEM =
  /^(?:PATH|PATHEXT|HOME|HOMEDRIVE|HOMEPATH|USER|LOGNAME|USERNAME|USERDOMAIN|USERPROFILE|MAIL|SHELL|COMSPEC|SYSTEMROOT|SYSTEMDRIVE|WINDIR|APPDATA|LOCALAPPDATA|PROGRAMDATA|TMPDIR|TEMP|TMP|PWD|OLDPWD|IFS|ENV|BASH_ENV|PROMPT_COMMAND|ZDOTDIR|DBUS_SESSION_BUS_ADDRESS|(?:LD|DYLD|NODE|GIT|SSH|XDG|ELECTRON|YUNOO)_\w*|PYTHON\w*|\w*_PROXY)$/i;
/** What signs an agent, AWS or GitHub in: set with the provider or the account, not as a key. */
const ACCOUNT = /^(?:(?:CLAUDE|ANTHROPIC|CODEX)\w*|(?:GH|GITHUB)_(?:ENTERPRISE_)?TOKEN)$/i;

/** Names that differ only in case are one: Windows reads them so. */
export const secretNameKey = (name: string) => name.toUpperCase();

/** The name a key is kept under, or why it cannot have it. */
export const checkedSecretName = (typed: string) => {
  const name = typed.trim();
  if (!isVariableName(name)) return Effect.fail(new BotSecretNameInvalidError());
  if (SYSTEM.test(name)) return Effect.fail(new BotSecretNameReservedError({ kind: "system" }));
  if (ACCOUNT.test(name) || isSignInVariable(name)) {
    return Effect.fail(new BotSecretNameReservedError({ kind: "account" }));
  }
  return Effect.succeed(name);
};
