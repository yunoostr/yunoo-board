# Environment authentication

The environment issues its own sessions and enforces their capabilities. See
[SECURITY.md](../../SECURITY.md) for the overall threat model.

## Scoped sessions and delegation

- **Narrowing only.** Pairing delegates a set of scopes. Exchanging a bootstrap credential can
  narrow a grant, never widen it. Client labels and device metadata have no authorization role.
- **`access:write` hands out what the session holds and revokes anything.** Every route that
  returns a credential to the caller requires `access:write` and every scope that credential
  carries: a pairing link, an MCP sign-in approval, and a link code from a linked environment.
  Revoking is not capped by the caller's scopes.
- **Why the default grant includes management scopes.** `terminal:operate` and
  `orchestration:operate` already grant OS-user execution (which can invoke `yunoo auth session issue`),
  so withholding access management from the default grant would not be a real boundary.
  Narrower clients receive explicit scopes.
- **No recoverable secrets in read models.** Only the creation response returns a raw pairing
  credential; access listings expose metadata only.
- **DPoP binding.** Browser cookies, bearer tokens, and DPoP tokens share the scoped session model.
  DPoP binds tokens to a client proof key; an invalid proof must fail rather than fall back to
  bearer auth. Plain paired DPoP sessions renew in place so live sockets and Sharing & access rows
  stay stable; CLI and desktop sessions never self-renew so revoking cuts them off.
- **WebSocket tickets and per-RPC authorization.** Bearer and DPoP clients mint short-lived tickets
  over authenticated HTTP so long-lived tokens never appear in socket URLs. DPoP RPC tickets stay
  proof-key bound at upgrade. A successful handshake grants no extra authority: every RPC declares
  and checks its required scope in [`RpcAuthorization.ts`](../../apps/server/src/auth/RpcAuthorization.ts).
- **A session that only reads stays within the projects.** Without `orchestration:operate`,
  `terminal:operate` or `source-control:write`, a session reads Git state only in a folder
  [`KnownWorkspaces`](../../apps/server/src/workspace/KnownWorkspaces.ts) contains. A source control
  host's media is fetched with the server's sign-in only for a project's repository, and as someone
  signed out for any other, so public media still loads. Pull requests, a git host's issues and
  repository lookups are read only in the projects' repositories (`isProjectRepository`), over RPC
  and over HTTP; a new read that takes a repository needs the same check. Where the host picks the
  repository itself, from a bare number or a pasted reference, check the one the answer came from
  (`isProjectPullRequest`, `isPullRequestInRepository`). For every session, the proxy
  serves a file only when its first bytes are an image's, a video's or a sound's
  ([`mediaSignature.ts`](../../apps/server/src/assets/mediaSignature.ts)).
- **Secret references need `providers:manage`.** A request that names a secret for the server to
  read needs `providers:manage` on top of its method's scope, whether the reference is saved in
  settings or used once, as in a secret request answered with a reference. Typed values need only
  the method's scope. Clients hide the secret provider picker from sessions without it.
- **Project scripts need `orchestration:operate`.** The host runs a saved project script itself,
  on worktree creation and on settle, so saving one needs `orchestration:operate` on top of
  `settings:write`, whether it arrives in a settings patch or a project update.
- **Backward-compatible scope evolution.** Token exchange intersects requested scopes with the
  pairing grant, dropping retired/unknown names and failing before consuming a link if none remain.
  Stored grants are never expanded when scopes split. Auth responses preserve legacy `scopes`
  alongside exact `permissions` so older clients and servers stay compatible.

## Non-standard principals

- **MCP clients (`mcp-client`) are a separate audience.** Outside agents authenticate on `/mcp` via
  PKCE OAuth ([McpOAuth](../../apps/server/src/auth/McpOAuth.ts)), with stateless client
  registration so unauthenticated callers cannot grow server state. Users grant read-only access or
  a runtime-mode ceiling rather than raw scopes. Every non-`/mcp` HTTP and WebSocket route rejects
  `mcp-client` sessions (except the read-only thread relay, client-pairing and identity routes
  restricted to [peer links](./05_remote.md#peer-links)). Every MCP tool must statically declare its access level in
  [`McpToolAccess.ts`](../../apps/server/src/mcp/McpToolAccess.ts), and thread-only tools must still
  refuse outside callers in handlers—hiding from tool listings is only discovery. A workflow run
  picks its own modes, so only a caller at the broadest mode a thread may run in here (full access,
  or an administrator's ceiling below it) can start or change runs, change what workflows store, or
  read webhook paths. Narrower callers can still read runs.
- **A project's worktree layout commands run only as a person approved them.** The commands come
  from the project folder's `yunoo.json` and run as the server's OS user, so each runs only after a
  client session holding `terminal:operate` approved its exact text for that project.
  [`TaskFolders`](../../apps/server/src/workspace/TaskFolders.ts) is the only place they run and
  checks the approval, managed policy, and who asked at every run. Recording an approval is a
  client RPC only: `yunoo/no-layout-command-approval-writes` keeps the write side out of every
  other module, MCP tools included. For an agent's own worktree request, a thread below Full access
  gets neither these commands nor the project's setup script, approved or not. The asking thread's
  modes are read when each is about to run, a thread recorded above the administrator's
  `maxRuntimeMode` is not in Full access, and neither is an asking thread that can no longer be
  read. A command that waited for another one's turn is checked again, who asked, file and
  approval, before it starts; one refused then ran nothing, so the project's `remove` does not run
  for it either.
- **Nothing runs by itself in the checkout of a pull request from outside the repository.**
  Opening one records `branch.<name>.yunoo-pull-request-source` before its worktree exists
  ([`outsidePullRequest.ts`](../../apps/server/src/vcs/outsidePullRequest.ts)); only a host that says
  the request is no fork, for the repository `origin` names on the same host, counts as
  `repository`. An SSH name is resolved to its host first, and `upstream` is not trusted. Cursor
  Origin's data does not name the head's repository, so its requests count as outside.
  `ProjectSetupScriptRunner` reads it at every start (launch, restore, settle), worktree creation
  and branch switches turn Git hooks off for such a branch. The rule follows the branch: one Yunoo
  creates from it inherits the mark.
- **The files of the workflows folder run only once a person allowed them.** They are code that
  runs in the server's process. A client session holding `terminal:operate` allows them after it
  was shown the folder and its files; the server grants nothing when they are no longer the ones
  shown. The consent is a row of the server's database, bound to the folder:
  [`WorkflowFilesConsent`](../../apps/server/src/workflows/WorkflowFilesConsent.ts) is the only
  thing `WorkflowRuntime` asks, and a consent that cannot be read counts as none. Allowing and
  stopping are client RPCs only: `yunoo/no-workflow-files-consent-writes` keeps the write side
  out of every other module, MCP tools included. The former `workflowsEnabled` setting is carried
  over once, on the first start with the consent, and never turns workflows on again. `false`
  there ends a consent carried over from it, not one a person gave since; an administrator's
  `false` keeps workflows off whoever allowed them.
- **A repository's push hooks run for an agent below Full access only as a person approved
  them.** `pull_request_create` pushes as the server's OS user, and Git would run the checkout's
  `pre-push` and `reference-transaction` hooks, which the agent may have written. By the rule
  above for who is in Full access, a thread below it gets every Git command of that call with
  hooks off (`GitVcsDriver.RepositoryHooks`), except the push itself once a person approved the
  hooks by a digest of their contents. Hooks are the files in the hooks directory and the ones
  Git's configuration defines (`hook.<name>.command` with `hook.<name>.event`, which Git 2.54 and
  later run, read from every configuration file Git reads and whatever those include). Off means
  `-c core.hooksPath=/dev/null` on the command line, which every supported Git honors, and
  `hook.<name>.enabled=false` for each configured hook. The driver reads the hooks again as its
  last step before starting that push. If they are not the approved ones, nothing is pushed and
  the person is asked about the hooks as they are now; if none is left to run, the push goes ahead
  with hooks off and no request. A hook file or a setting that cannot be read (anything but a
  missing file) fails the push: unknown never counts as no hook.
  The approved push gets a hooks directory of its own for as long as it runs, made under
  `push-hooks` in the server's state directory (outside every checkout, and not the system temp
  directory), holding one launcher per approved hook that starts the hook by its own path (so
  husky's `$0`-relative lookups still work); a file that appears among the repository's hooks
  during the push is not run, and every configured hook but the approved ones is disabled. Git
  skips a hook file it may not execute and pushes without it, so before Git starts the driver
  writes one more script there the same way and runs it. Unless that script ran and exited 0
  (the directory is on a `noexec` mount, the run was refused, or it did not end in time), nothing
  is pushed and the tool says the hooks could not be started. That is checked for the launchers
  only: a hook the launcher cannot start in turn fails the push in Git, as any failing hook does.
  Windows has no such permission and is not checked. The digest covers what it names and no more: each configured
  hook's name, command and the points of the push that start it, each hook file Git starts and, where that file is the shim husky 9
  and Vite+ install (`. "$(dirname "$0")/h"`), the runner `h` beside it and the script of the
  hook's name one directory up, such as `.husky/pre-push`. A named file edited after that last
  read and before Git starts it runs as edited, as does a configured hook added in that time.
  Only hooks are limited: other programs Git's configuration can name for a push, such as
  `core.sshCommand`, a credential helper or a remote helper, run as configured.
  The tool asks by MCP elicitation
  ([`McpClientInput`](../../apps/server/src/mcp/McpClientInput.ts)): a sessionless client is
  answered with the request and calls the tool again with the reply, so a handler that asks must
  be safe to run from the start twice. It reads that reply before any push
  (`McpClientInput.answered`): a decline pushes nothing, whatever the hooks are by then. A call
  asks at most three times; the request's state carries the count, so it holds across a
  sessionless client's calls. A client that cannot be asked gets the push with hooks off.
  The Claude and Codex adapters never answer a request Yunoo's own tool made, whatever the
  turn's runtime mode and whatever was allowed for the session: it always reaches the person.
  In those threads the approval is the person's answer in the app, not the client's reply. The
  request is kept with the thread's MCP session under an id of its own and the state it was
  asked for; the adapter, which receives the person's pending-request response, leaves the
  answer with the thread's requests that ask that message; and the tool pushes only when the
  request the reply names (by the id in its state) holds an approval for that state. That reads
  the request once and ends it. A reply of "accept" for a request the person did not approve,
  or one that is gone because the server restarted or the thread's session was replaced, pushes
  nothing: the tool fails saying Yunoo has no approval from the person, and the next call
  asks again. A decline or cancel in the reply pushes nothing whatever the app recorded.
  For a client Yunoo shows no request for (an outside MCP client that declared elicitation,
  or a provider whose adapter does not pass on the person's answer), the client's reply is all
  there is and is taken as the person's answer.
  What those files go on to run, such as a package script or a file they source, is not part of
  the digest, so an approval is for the named files and not for everything the push executes.
- **Peer-link client pairing.** Only a full-access peer link may mint a one-time client pairing on
  the linked environment (since full-access agents can already run `yunoo auth pairing create`). The
  linked side enforces this itself, and the operation stays a human-triggered RPC/HTTP route rather
  than an MCP tool. The same route mints a code that links another environment at a chosen access
  level, and the linking side's RPC requires the caller to hold that level's scopes.

### Desktop frontend selection

The [native picker](../../apps/desktop/src/window/DesktopFrontendPicker.ts) authorizes code and future edits to run with the desktop bridge and the existing app origin. Keep this decision outside renderer IPC, synced settings, deep links and agent tools. The desktop preference pins a canonical build folder or a development server origin and worktree public key. A URL alone cannot establish which checkout now owns a port.

The [Vite plugin](../../apps/web/vite/desktopFrontend.ts) keeps its signing key outside the served tree. The [desktop proxy](../../apps/desktop/src/electron/FrontendServer.ts) verifies fresh proofs for the connection and assets before serving them on the desktop origin. Vite hot reload notifications use the normal WebSocket, so use a trusted network. After a disconnect, the desktop keeps the override and reconnects only to the same pinned key. Once it installs the new instance, new requests reject the old one; per-request challenges already stop replayed proofs. The renderer can check whether an override is active and restore the bundled frontend. Only the native picker can select a new source.

### Reusable dev credential

Web development servers can accept a fixed `YUNOO_DEV_AUTH_TOKEN` across worktrees and ports on one
hostname (see the [development runbook](../operations/00_development.md#reusable-dev-credential)). It
grants administrative access and is ignored by desktop and non-development servers.

Each environment hashes the value into its own database record and keeps independent SQLite state,
signing keys, and revocation state. Normal credentials always take precedence: a rejected normal
credential never falls back to the reusable dev credential.

## The environment is the filesystem boundary

Projects are organizational boundaries, not filesystem sandboxes. `filesystem:read` permits reading
any file the server's OS user can read (for example, artifacts an agent writes in a temp directory,
or a folder a worktree links in from outside it). Writes stay inside the workspace root, symlinks
included; see [`WorkspaceFileSystem.ts`](../../apps/server/src/workspace/WorkspaceFileSystem.ts).

Signed asset URLs are bearer credentials for a single canonical file, rechecked by device/inode
identity on serve ([`AssetAccess.ts`](../../apps/server/src/assets/AssetAccess.ts)). They never
grant access to sibling files, with one exception: the URL of an HTML page opened from a workspace
also serves the files that page loads (styles, scripts, images, media, fonts and other pages) from
the page's own folder and the folders below it. It serves no hidden file, and no file that a link
in that folder points to outside it. Because `filesystem:read` is checked only at mint time, an
issued URL remains valid until it expires even if the session or grant is revoked.

## Secrets and programs of the same user

The Composio key opens every app the user connected to Composio
([`ComposioKeyStore.ts`](../../apps/server/src/composio/ComposioKeyStore.ts)). It lives in the
server's secret files on every system, one operation at a time. On macOS and Linux the file is mode
600 in a 700 directory. On Windows, where those modes do not apply, what protects it is the access
list of the user's profile folder, which holds the data directory: the user, administrators and the
system. Secret files are written whole under a temporary name created with their final
permissions, flushed to the disk before they take their name, and a temporary file a crash leaves
behind is removed at the next start. An empty key file reads as no key, and on Windows a key file
another program holds is reported as such, the previous key staying. The key never
goes into a log, a settings backup or an environment variable. A system vault would hand it to any
program of the session all the same: separating agents from the user is what protects it.

The keys the owner keeps for bots ([`BotSecrets.ts`](../../apps/server/src/bots/BotSecrets.ts)) are
secret files too, one per value, under a random name. `userdata/bot-secrets.json` (mode 600) says
what each is called, what it is for and which bots get it, and holds no value. No answer of the
server has a place for a value, and its logs withhold it. Adding, changing or deleting one needs
`providers:manage`, and reading the list `settings:write`; `/mcp` has no tool for them. A key names a
bot by its id and its creation date: a deleted bot loses its access, the key stays, and a bot made
again under that name starts without it. A bot that cannot be read gets no key until it can. While the
bots' folder is empty or missing, as a disk not yet there, no choice of bots is erased. A new
value is a new file, listed as unused until the key points to it, so a server that stops in between
removes it at its next start. A list that cannot be read is reported as such and never replaced.

A bot's keys go to Claude Code and OhMyPi as environment variables, for the threads that carry its
`botId` ([`threadSecrets.ts`](../../apps/server/src/bots/threadSecrets.ts)). A variable set on the
provider wins. The runtime policy and the bot's instructions hold names, uses and a revision, never
a value: the adapter reads the values through `botSecrets` right before it starts the process. An
added or replaced key starts the process again at the next message, or once its background work has
ended. A key taken back closes the session, with its background work and the wakes it waits for; a
turn under way ends first.

Codex runs many threads in one process, so there the keys are thread config,
`shell_environment_policy.set`, and never the process's environment: each thread's commands, and its
subagents', get only its own ([`CodexAdapterV2.ts`](../../apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts)).
A variable set in Codex's own config wins too. A loaded Codex thread keeps its keys across a resume,
so a change unloads it first. A key taken back ends the work of the threads that hold it, and the
others in the process go on. The provider event logs withhold the values, whatever a key is called.

The Composio client ([`ComposioClient.ts`](../../apps/server/src/composio/ComposioClient.ts)) reads
the key for each request and sends it in a header Effect redacts from traces. Every call has a time
limit, and it keeps none of a response it cannot decode, since an account's body can hold tokens.
Links and logos pass only in https on Composio's own hosts, and its texts are kept as plain text. It
asks for no return address: Composio shows its own last page and the server follows the account. It
deletes only an account of this environment, read again just before, and never the Composio copy of
a tracker Yunoo connects itself. The catalog, this environment's accounts and connections still
pending are saved to `userdata/composio.json` (mode 600) under a hash of the key, so they show
without network for that key only. The file is written one change at a time under a temporary
name.

[`AppSignIns.ts`](../../apps/server/src/composio/AppSignIns.ts) connects and disconnects accounts,
for whoever has the right to manage providers. The server follows each sign-in until Composio says
how it ended, after a restart too, and every device sees the same one, so a second click or a second
device finds it instead of starting another. A poll that fails changes nothing; past its link, a
sign-in is asked about every minute, and forgotten after three days only when the key is gone or
refused. The client
opens the page on the person's own device, and only on `APP_SIGN_IN_HOSTS`. A new account gives no
bot any right. Composio cannot sign an account in again in place: a new one is connected, takes the
bots' rights, then the old one is deleted and its name given to the new one: Composio refuses the
same name twice, so the name is written down first. Which one took whose place is kept for good, whatever the
key: on a page that still shows the former account, less access applies to the new one, and more is
refused. When two sign-ins of the same account both end, the first one takes its place, and the
second is one more account, with no bot. Canceling deletes an unfinished connection; an account
connected before that stays, and the person is told. Disconnecting names the bots that lose the
account, and the server refuses when it knows another one, or when it cannot tell whether a new
sign-in of that account is over. No right moves off an account, nor to it, while it is being
disconnected. [`AppSignIns.sequences.test.ts`](../../apps/server/src/composio/AppSignIns.sequences.test.ts)
plays every short sequence of these actions: an access taken away is left nowhere, and no bot loses
one without having been named.

Composio has no app of its own at some providers, X for one: it then takes the person's. The client
asks for what that takes (`apps.ownApp`), shows the return address, and sends the codes with the
sign-in. The server gives them to Composio as an auth config and keeps only its id in
`composio.json`, so a sign-in given up on does not ask for them again. They follow the key's rules:
redacted on the way, never sent back, and left out of errors, whose cause is dropped because the
request holds them. Other codes replace the former ones once no account uses those, and the last
account to go takes them along. A deletion cannot be undone, so only the sets made here are deleted,
whose ids are all kept, and only once Composio lists no other account that uses them in the whole
project. In doubt they stay. The confirmation speaks of the codes only when they go (`codesGoWith`).

Clients never contact Composio. They ask the server for the catalog and the accounts
([`AtelierApps.ts`](../../apps/server/src/composio/AtelierApps.ts)), with the right to change
settings, and get a reason such as `no-key` in place of Composio's own errors. The server also
fetches the logos ([`AppLogos.ts`](../../apps/server/src/composio/AppLogos.ts)), without the key and
only from Composio's hosts, keeps them 30 days in `userdata/app-logos` and serves them under a signed
address. The Atelier shows all this only when the `appsEnabled` setting is on; it is off by default.

A bot's right on an account is read, or read and write. `apps.setAccess` gives, changes or removes it
and needs the right to change settings, as do `apps.actions` and the address of the logos. No tool
does it: a bot's credentials are accepted on `/mcp` only, so a bot changes neither its own rights nor
another's. The app tools read the rights at each call, and one last time right before it is sent, so a
change holds in a session already open; a call Composio has already received is not recalled. Giving a right checks that the account belongs to
this environment and that `appsEnabled` is on; removing one never waits for Composio, and a grant
that comes back late never undoes it. What each level allows is decided in one place, `allows` in
[`BotAppAccess.ts`](../../apps/server/src/composio/BotAppAccess.ts): it checks every call and makes the
lists of the app's page. The right of a bot whose file cannot be read waits for it, shown and
removable.

Every call a bot makes leaves a line in `app_calls`
([`AppCalls.ts`](../../apps/server/src/composio/AppCalls.ts)), written before the call is sent, or
with its reason when nothing was sent. It holds the bot, the account, the tool, the outcome and a
short label: the words of a search, the title of what is made or a channel, only for the tools listed
in [`callLabel.ts`](../../apps/server/src/mcp/toolkits/apps/callLabel.ts), with addresses masked. No
argument, answer or error of an app goes in, nor in the server's own log or traces, and an account
or a tool the bot made up is not named. The same refused call within an hour adds to its line. A line names the bot
that asked only when every message of the turn is a request of that one bot. After 30 days, or when a
person clears the history, refused lines are deleted and the others keep only what `RunAppData` and
the month's count read, up to 32 days: bot, thread, account, app, dates and outcome. The thread itself
and the provider event log of its session (`logs/provider`, 14 days) keep what the bot sent and read,
as for any conversation.

`apps.cut` stops every app for every bot without touching their rights, so `apps.restore` gives back
the rights as they stand then: one removed meanwhile stays removed. The cut holds in memory from the
moment it starts, and in `apps_cut` through a restart. It is read last, right before a call is sent,
with nothing to wait for in between; a call already sent is not recalled. Reading or clearing the
history, cutting and restoring need the right to change settings; any device that reads the
environment sees that the apps are cut (`apps.status`). Apps can be cut while `appsEnabled` is off,
not restored.

Two things stop bots while their rights stay as they are, and each is told once
([`AppTroubles.ts`](../../apps/server/src/composio/AppTroubles.ts), `apps.troubles`). An account is
lost when Composio says it is expired, revoked or disabled: the server learns it from any list it
reads, from a look at the account after a call that failed, and from a read every hour while apps are
on. The plan is used up when Composio answers 402 to a call; a 429 (too many calls at once) or an
outage is neither. Composio gives no date for either, so clients say when this server first saw it,
and never when the plan starts again. Both are kept in `composio.json`, so a restart tells nothing
twice, and go with the key. A lost account leaves the list once it works again, is replaced or is
gone; a pause ends with the first call that works, or after 31 days, longer than any plan's month.
Until then calls are refused here, before any person is asked, except one every 15 minutes that finds
out. `apps.dismissPause` puts the message away on every device, for that pause only. Any device that
reads the environment sees both, with the bots concerned and never whose accounts they are; acting on
them needs the same rights as elsewhere. Bots are told what happened, not to try again, and to say so
in their answer.

The key goes in and never comes out
([`ComposioConnection.ts`](../../apps/server/src/composio/ComposioConnection.ts)). A client with the
right to manage providers sends it in a redacted field; the server refuses a Composio Connect key
(`ck_`) without sending it anywhere, asks Composio about the others, and saves only a key that
worked. Clients then get a state, the linked apps and the date it was saved. When a key takes
accounts away from bots, nothing is saved until the client confirms what each bot loses, account by
account, and a right given meanwhile is asked about again. Bots whose file cannot be read are named
too, since they keep their rights. Everything that waits on Composio, app names included, is read
with the new key before it is saved, so a cancellation until then changes nothing. The save itself
is never interrupted halfway, and whoever asks for the state during it gets the outcome: a client
that canceled asks again and says which key is in use. Disconnecting removes the
key and what was read with it; the accounts stay at Composio and the bots' rights in Yunoo, so a key
of the same project finds them again. A call still running under an earlier key changes nothing for
the new one. Bots get the app tools only while `appsEnabled` is on and the key works, and a call
that waited for a person's approval is refused if apps were turned off meanwhile.

A bot that must ask first leaves its call with the request: `appCall` holds the arguments that will be
sent, the account, the tool and the bots up the chain
([`appCallRequest.ts`](../../apps/server/src/mcp/toolkits/apps/appCallRequest.ts)). Clients build the
card from it, in their language, with `appCallCard` in
[`appCallApproval.ts`](../../packages/client-runtime/src/state/appCallApproval.ts). Emails, events,
Slack messages and Notion pages have their own layout, chosen by the exact name of the tool. A field a
layout does not know, or whose value it does not expect, is listed under its own name: none is left
out. The account is named by one rule, `appAccountName` in
[`appAccountName.ts`](../../packages/shared/src/appAccountName.ts), on the accounts the Atelier
lists, from the oldest to the newest, so its number is the one of the app's page; when they cannot be
read, the card says so. Text from a bot or an app is shown as text, with its invisible and direction
characters named.
The message of the request says the same in English, for clients and providers that do not read
`appCall`; a call too large for that message is refused.

A yes holds only for the card that was shown. Right before the call is sent, everything the card names
is read again: the bots up the chain and their rights, the app, the account and the tool. When any of
it changed, nothing is sent, the thread says so (`appCallChanged` on a system notice), and the bot may
ask again with a new card.

A bot's calls are held to its own rights and to those of every bot that asked it to act
([`threadChain.ts`](../../apps/server/src/bots/threadChain.ts)). A copy of a thread, a side chat and
a delegated task keep those of the thread they come from. The same bots decide which workflow runs
it reads ([`RunAppData.ts`](../../apps/server/src/composio/RunAppData.ts)): a run is withheld when a
thread that fed it called an account one of them lacks. The threads that fed a run are those of its
steps, those that started or signalled it, those that told these something, and the same for every
run that invoked, started or signalled it.

A run keeps who started it (`workflow_runs.started_by`) and where what it was given since comes from
(`workflow_run_feeds`). A caller names its own thread, so a source can withhold a run and never opens
one. A start or a signal that does not say counts as from nobody known: say `own` for what the
server or its owner gives. What a bot itself gave a run does not withhold it from that bot.

Once bots have used an app here, a run is also withheld when its sources cannot be told: a deleted
thread, a run older than the kept trace of calls, one started by an outside call or by nobody known,
one whose step read the workflows' store or the list of other runs. The store is withheld as a
whole. A step on another machine withholds its run when bots have used an app here or `appsEnabled`
is on; an app used on that machine alone is not known here. The bot then gets how the run went and a
reason. A person, and a thread no bot is behind, read everything.

None of this is a boundary against a program of the same OS user that sets out to get the key, and
agent commands run as that user. What the server does close:

- It starts with `--disable-sigusr1` (desktop backend, the `yunoo` executable, the `yunoo`
  command the app installs, and WSL), so a signal no longer opens Node's inspector to any program
  of that user.
- It removes its own secrets (`YUNOO_DEV_AUTH_TOKEN`, `YUNOO_EXPO_ACCESS_TOKEN`) from the
  environment its children inherit, and reads them from a snapshot.

## Bots under an account of their own (Linux)

With protection on, a bot's thread runs its agent under `yunoo-bots`, an account without login
that can't read the owner's files nor the server's state. Threads without a bot stay the owner's.
Settings → App protection turns it on and off, behind `appsEnabled`; an app of the Atelier offers to
turn it on. The `yunoo protect` command does the same.

- **Turning it on** asks for one administrator step, once: it makes the account and its group, a
  sudo rule that only lets the owner run commands as that account (never as root), and with
  systemd a manager for the account. A failed step undoes only what this run made, so a
  protection already on stays as it was; two activations at once don't overlap, and a second
  owner on the same machine is refused, and so is an activation for another owner while the
  files kept from the first owner's bots are still there. An administrator can do it for the account Yunoo runs
  under (`--user`); the owner's own files are then read and written as the owner, never as
  root. It first names the bots that won't start under protection
  ([`botReadiness.ts`](../../apps/server/src/protect/botReadiness.ts)): on an agent other than
  Claude Code and Codex, or on a provider set with a key or an address of the owner's, which bots
  never get. It also names the provider settings the others go without, never their content. The
  scripts it runs
  ([`scripts.ts`](../../apps/server/src/protect/scripts.ts)) come with each launch, so an update
  of Yunoo never asks again. `protect.json` in the state folder says it is on.
- **In WSL** protection doesn't hold, so it is never offered: `setup.turnOn` is `none` and the
  command refuses. One an earlier Yunoo turned on there stays as it is: `setup.holds` is false,
  Settings and `yunoo protect status` say so, and `--off` still takes it away.
- **The owner's home folder** must be closed to other accounts, or the bots could read files there:
  turning protection on stops before it changes anything when any account can list it or go through
  it, and says which command closes it. Yunoo never changes that folder's rights itself. Opened
  while protection is on, `yunoo protect status` says it. What the owner keeps outside that folder
  has its own rights, which nothing checks; the server's state folder is always the owner's alone.
- **From the app** ([`ProtectionSetup.ts`](../../apps/server/src/protect/ProtectionSetup.ts)):
  `botProtection.turnOn` does the same where the machine can ask for the password in a window of its
  own, through the system's own `pkexec`: Yunoo never sees it. What needs no right comes first (the agents'
  download), so there is one window. The root shell then waits for a word from the server before it
  changes anything: given up, or the server gone before that, the machine stays as it was; after it,
  nothing stops it halfway. `setup.turnOn` says what a client may offer: `window`; `command` without
  a desktop session, over SSH, or once `pkexec` found nothing to ask with; `none` on macOS, on
  Windows and for a Yunoo running as root. `botProtection.turnOff` goes the same way, and only one
  of the two runs at a time; a server from before it has no `setup.turnOff`, and gets the command. `setup.turnOff.left`
  is what the command would have told of files or sign-ins left to look at; `gitHubKeysLeft` says
  which kinds of GitHub key may still work, read again from `bot-github-keys.json` while protection
  is off, so also after a restart or the command. These calls take the scope
  of the providers' settings, which no bot and no read-only device has.
- **The bots' own agents** ([`agentReleases.ts`](../../apps/server/src/protect/agentReleases.ts)):
  bots never run the owner's Claude Code or Codex, often in the owner's home. `yunoo protect`
  downloads both from their publishers before it changes anything, checks their size (Claude Code)
  and SHA-256 against what the publisher announces over HTTPS, and starts each once as the bots'
  account before protection goes on: a failure on the way leaves the machine as it was. The signature of Claude Code's
  release list is not checked. They live in `/var/lib/yunoo-bots.agents/<agent>/<version>`, the
  owner's to write and the bots' group's to run; the `current` link names the one bots start, and
  the launch follows it to the version itself. While protection is on, the server
  ([`BotAgents.ts`](../../apps/server/src/protect/BotAgents.ts)) looks once a day for a newer
  release that Yunoo supports, tries it as the bots, then moves the link. An update that fails
  leaves the bots on what they have. The earlier version goes a day later, once no bot runs it.
  With update checks off in the settings, only a version Yunoo no longer supports is replaced.
  What depends on the system (its name at the publishers, running as the bots' account) is in
  [`system.ts`](../../apps/server/src/protect/system.ts), its scripts in `scripts.ts`.
- **Launching** ([`BotAccount.ts`](../../apps/server/src/protect/BotAccount.ts)): before a bot's
  provider session opens, the server checks that sudo lets it act as the bots' account, and
  fails the task with its reason otherwise; a bot's thread never falls back to the owner's
  account, in either adapter. The agent starts in a session of its own, without a terminal, and
  with an empty environment plus the variables Yunoo set for it and locale and terminal ones.
  Of its provider's settings it takes the models named there and when Yunoo compacts an idle
  conversation (`idleCompaction`, which Yunoo acts on itself and reads live), and nothing else
  ([`botsProvider.ts`](../../apps/server/src/protect/botsProvider.ts)): each adapter opens
  protected bots' sessions (`openBotsSession`) from its defaults plus that written list, so a
  setting added later stays out until it is added there. When a protected bot reaches a usage
  limit, the owner's hub isn't asked when it ends.
  No value travels on a command line or through sudo, which writes down both: the values come on
  descriptor 5, and inline `--settings` and `--mcp-config` become files only the bots' account
  reads, deleted with the run; a stop also deletes those any run left without a process.
  The machine's network settings in the owner's environment (proxy, certificates) reach the bots
  only when Yunoo sets them for the agent. MCP configuration already goes over stdin (Claude) or JSON-RPC
  (Codex). Other providers, and terminals or the browser of a bot's thread, are not moved: a
  bot's thread on another provider fails while protection is on.
- **The bots' own sign-in** ([`BotSignIn.ts`](../../apps/server/src/protect/BotSignIn.ts)): each
  agent is signed in once under the bots' account, for every protected bot, with the flows that sign
  the owner in; only the program that runs is the bots' own copy, as the bots, so the owner's
  sign-in is neither read nor changed. The `provider.auth.*` calls take the two ids of
  `BOTS_SIGN_IN_INSTANCE_IDS` for it and ask for the same right as the owner's sign-in; signing in or
  out stops the sessions that use that sign-in and no other. Claude Code signs in with claude.ai's
  code page or a token from `claude setup-token`, Codex with a device code. The token is kept in the
  bots' home, readable by their account alone, and the agent's own process reads it: it never
  travels in an argument, but any program a bot runs can read it, as it can the agent's own sign-in
  files. Until a screen does it, `yunoo protect login claude|codex` runs the same flow.
- **The bots' own sign-in to GitHub**
  ([`BotGitHub.ts`](../../apps/server/src/protect/BotGitHub.ts)): one for all of them, given with
  `yunoo protect login github` and taken back with `yunoo protect logout github`
  (`provider.auth.*` takes `BOTS_GITHUB_SIGN_IN_INSTANCE_ID` for the same flows). By default
  GitHub CLI signs in through the browser, with every right it asks for (`repo`, `read:org`,
  `gist`; `workflow` is not given); `--with-token` takes a fine-grained token for chosen
  repositories on the standard input. The key is only in gh's own file in the bots' home. The
  launch sets `GIT_CONFIG_SYSTEM` (git 2.32 or newer) to settings of Yunoo's that rank below the
  bots' and the project's: github.com goes by https even when the address is an SSH one, with gh
  asked for the key each time, and commits carry the account's public name and its `noreply`
  address. So the project's configuration is untouched, no key is in a thread's environment, and
  one taken back stops working in open threads too. Any other host is refused with a message, as
  is a short name from the owner's SSH settings, which can't be guessed. The bot's instructions
  say the same.
- **Taking the GitHub key back** ends it at GitHub, then here whatever GitHub answers. `gh auth
  logout` revokes the key of a browser sign-in (gh 2.106 or newer: an older one is refused at
  sign-in); for a fine-grained token Yunoo asks GitHub's `POST /credentials/revoke`. Neither is
  taken for proof: Yunoo says that GitHub no longer takes the key only once GitHub refuses it to
  Yunoo itself, and only when it is the one the bots were given. For that, `bot-github-keys.json`
  in the owner's state folder, out of the bots' reach, holds a hash of each key given and not
  known to have ended, never the key. A token is noted before the bots' account gets it, and not
  given when that fails; if the sign-in then fails, the note goes only when GitHub refuses the
  token to Yunoo. A browser sign-in's key is noted as gh reports it, or as an unknown one. When
  the key found is another one, or there is none, or no record, Yunoo says that one may still
  work, and which page of GitHub ends it (`gitHubKeysLeft` for a client: `account`, `token`). After a browser sign-in "GitHub CLI" stays in the
  account's authorized applications: it is shared with the owner's own gh, so revoking it there
  signs that one out too. Pushed work stays.
- **Whether they are signed in** ([`signIns.ts`](../../apps/server/src/protect/signIns.ts)): the
  agent says so (`auth status`, `login status`), which can't tell that a sign-in no longer works. A
  turn the service refuses for it marks the sign-in files as expired (`bot-sign-ins-expired.json`),
  until they change or a turn goes through; after 15 minutes a turn may try again. Before each turn,
  a live session's too, a bot without a sign-in that works is refused at once with
  `yunoo_bots_sign_in_claude` or `yunoo_bots_sign_in_codex`, and a bot that can't run under protection
  with `yunoo_bot_cannot_start`; clients put both in their own words. `botProtection.subscribe`
  ([`botProtection.ts`](../../apps/server/src/protect/botProtection.ts)) gives a screen each agent's
  version, state and bots, the bots that can't start or go without some settings, and where turning
  protection on is at. Its first answer is immediate: an agent not asked yet is `checking`.
- **Yunoo's tools** ([`botTools.ts`](../../apps/server/src/protect/botTools.ts)): a protected bot
  calls only the MCP tools a written list allows, checked by the gateway at each call. It reads
  and writes to bots' threads only (not one whose live session still runs as the owner), stays in
  this environment, and can't handle worktrees or pull requests from Yunoo, use the browser or
  devices, or change settings. A test fails when a tool has no rule. Thread lists and searches leave
  the other threads out before anything is ranked or counted (`protectedCaller`).
- **Threads a protected bot opens** (`yunoo_thread_launch`, `create_threads`, `delegate_task` in a
  worktree, `send_to_bot`, scheduled tasks): `ThreadLaunchService.botsWorkspace` says where each
  works, always a new worktree of the bots' copy, from the owner's local branch, or from a branch or
  commit of that copy: a child or a bot written to goes on from its parent's commit. It refuses
  rather than guess: a remote branch, an existing worktree, a project that isn't one Git repository
  (so a main chat, which has none, names a project). `protectedPlacement` adds that a bot opens
  threads only in its own projects. A scheduled task asks again where it works each time it runs.
  What counts then is who wrote its prompt, not who made the task or which bot it has now
  (`automation_bot_prompts`, one row per prompt a bot wrote, set with the save): a bot's words leave
  only for a bot's thread, in a project the bot that wrote them still has, or the task is paused and
  says why. Only the owner's own rewriting makes a prompt theirs. A task an agent made before those
  rows existed, with no bot left on it, still counts as the owner's: before protection goes on, the
  app names those tasks ([`unsignedTasks.ts`](../../apps/server/src/protect/unsignedTasks.ts)). The same goes for what else leaves
  later: a call that waited, a failed start tried again, an answer between bots and the resume after
  a usage limit never go on as the owner in a thread that lost its bot. A task that opens a new thread runs with the bot's own
  rights and no word of who asked, so a thread working for another bot, or with fewer tools than its
  bot, schedules only in itself. A model names a protected bot's branch only from what
  the owner typed, as that model runs under the owner's account.
- **The bots' copies** ([`scripts.ts`](../../apps/server/src/protect/scripts.ts),
  `BotAccount.refreshCopy`): the owner's project folder stays where it is, untouched. The bots
  work on a copy of its repository of their own, in `/var/lib/yunoo-bots/work`, keyed by the
  project's id. Yunoo streams the objects past what it sent last time, as it noted itself, never
  as the copy says, keeping only those the owner still has, and sends everything once when that
  fails (`git pack-objects`, owner side, into
  `git index-pack`, bots' side), so a first copy of a large repository takes a while (Yunoo's:
  1.25 GB in about 16 seconds to pack) and an update without news almost nothing. The owner's
  branches and tags and the push address, with any credential taken out, come on the launch's
  input descriptor, never in arguments. A password, parameters or fragment are taken out of the
  address, and the user name too but for ssh (`git@`); a token written in its path is not
  recognized, so it isn't protected. The branches land in `owner/*` and the tags in
  `owner-tags/*` and, unless the bots have a tag of that name of their own, in `refs/tags`, those
  the owner no longer has going first. The copy tracks `origin`, so a bot's push counts as
  pushed. Never sent: untracked files, the stash, a submodule's contents (the copy keeps its
  pointer), Git LFS files (their pointers come, not the files). A partial clone is refused with
  what to fetch. A task's worktree starts from the owner's branch, or from a commit the
  bots made there. The bots never write in the
  owner's `.git`, and git's refusal to act in another account's repository stays.
  Updates of one copy go one at a time, under a lock in Yunoo that the bots can't hold. A send
  gets 15 minutes; past that it ends on both sides (the bots' processes are stopped by the run
  name they carry from the start) and isn't tried again. A copy that takes nothing more, even
  everything at once, is set aside as `<name>-aside-<date>.git` and made again. It is erased only
  when every git command of a count answered and found no work: no commit on any ref or
  worktree HEAD beyond the owner's branches and tags and the push address the copy tracks, no
  changed file, no stash. Otherwise it stays, which the server logs. Three may wait per copy: then updates stop, saying how to look at them
  and erase them as the bots' account, and `yunoo protect status` lists them with their size. A
  copy git can't count all through counts as holding work for `--off --delete` too. A failed write of what was sent is
  logged, and the next update then sends everything. `--off` keeps the copies; `--off --delete`
  first counts that same work, as the bots' id even once the account is gone, and erases them only after a yes in a terminal or
  `--yes`. A protected bot's task gets a worktree of the copy (`ThreadLaunchService`); so does the trial of a skill draft, which never works in the owner's folder. One that can't be made
  leaves neither folder nor branch, and touches no folder that was there before; a launch that fails
  later removes the ones it made, in the copy only: the
  same branch works next time. A bot's thread
  whose folder isn't the bots' (a worktree of the owner's, a thread made before protection, a skill
  draft being written) doesn't start. The failed turn carries the code
  `yunoo_bot_owners_folder`, which clients put in their own words (`providerFailureMessage`): start
  a new thread in the project, in a new worktree.
- **What a protected bot reads of its owner's** ([`botFolders.ts`](../../apps/server/src/protect/botFolders.ts)):
  its `SOUL.md`, memory and skills stay where they are, the owner's, and `remember` writes there as
  before, so turning protection on or off moves none of them. The bots' account reads copies in
  `/var/lib/yunoo-bots.given/<server>/<bot>`, outside its home: the owner alone writes there, the
  bots' group alone enters. `RuntimePolicy` puts those paths in the bot's instructions and lists
  the copies; `BotAccount.ready` brings them up to date before every turn, on a live session too,
  and takes away what the owner removed: a file at once, a skill once no live thread of the bot
  was told about it. `bot.json` and the bot's settings are never given. Links are not followed out
  of the bot's folder, hidden files are left out, and a skill stops at the size an imported one may
  have. A bot under protection finds none of the home's skills by itself, so the ones it has are
  all named in its instructions by path.
- **A bot's main chat** works in `/var/lib/yunoo-bots/chats/<server>/<bot>`, a folder of the bots'.
  The thread still names the owner's `bots/<bot>/chat`; only its turns are sent elsewhere, so the
  same chat goes on when protection goes off. The owner's files come once per activation
  (`BOT_CHAT_SCRIPT`), and a folder kept from an earlier one is set aside whole as
  `<bot>.aside-<date>`. An `--off` cut short, or that couldn't bring every chat back, keeps what
  `protect.json` said in `protect.off.json`, so on again is the same activation. `--off` brings back what the bot wrote (`CHAT_SEND`, `CHAT_RECEIVE`), once no
  process of the bots' is left: read as the bots, written as the owner, into the bot's `chat` folder
  only. Regular files alone, never executable. Hidden files, links and agents' instructions or
  settings stay, as a program the owner runs there would obey them, and so does every folder that
  holds a `HEAD` on either side, with all below it; the command says how many and where. A file that differs is brought
  back and the owner's kept beside it as `<name>.before-<date>`; one whose place is a link or a
  folder goes under `from-protection-<date>`, as do changes to a repository of the owner's, code or
  a package file at the top of the chat, and all that differs of a folder set aside before it came
  back; the command names that folder. `<chat>.returned` marks what came back. A chat, set aside or
  not, that can't come back is named, and then `--delete` erases nothing.
- **Known limit: the bots share one account.** Protection keeps bots from the owner's files, not
  from each other's: a bot can read what is laid out for another one. One account for all of them
  is the choice made here.
- **Programs Yunoo runs in the bots' folders** ([`botsCommand.ts`](../../apps/server/src/protect/botsCommand.ts),
  asked by `VcsProcess` and by the git driver's own spawn): a command runs as the bots' account
  when a folder it opens is theirs, in their home or owned by their account anywhere else (a
  machine's git may be set to open any folder), or is reached through a link or a folder of theirs.
  It looks at where it starts, and for git at what `-C`, `--git-dir`, `--work-tree`, `GIT_DIR`,
  `GIT_WORK_TREE` and `GIT_COMMON_DIR` name, at the repository git finds from there, and at that
  one's own when it is a worktree. A path that doesn't exist is decided on its nearest folder that
  does. On Linux, the command then gets the paths that were looked at, without a link: one that
  leads elsewhere meanwhile changes nothing. Their account's id is the owner of
  `/var/lib/yunoo-bots`, which stays once the account is gone. Whether protection is on doesn't
  matter: there a command never runs as the owner, and without protection sudo refuses it. It
  gets an empty environment but git's settings and the language, and no terminal, so a
  repository's own configuration and hooks run nothing as the owner. Yunoo pushes nothing from
  there and says to ask the bot, signed in as itself. Git's refusal of a folder another account
  owns (`safe.directory`) is never turned off either. In a repository of the owner's, git doesn't
  run, and says which file, when the bots own or can reach and write its settings or its hooks: it
  runs the programs they name. That refusal is an error of its own (`VcsGitRefusedError`), decided
  before anything starts and never taken for a missing repository; its text reaches the person.
  Git started by any other means in the server or its packages is listed with its reason in
  `vcs/gitLaunches.test.ts`, which fails on a new one. The owner's other programs don't start in
  these folders (`ownersFolder`): no setup script, terminal, editor or agent of the owner's, nor its
  look for a project's skills; a title or a commit message is written from an empty folder.
- **Reading a bots' file** for the app or a page (`BOT_READ_SCRIPT`, `BOT_READ_NAMED_SCRIPT`) runs as
  their account, on the file once it is open: a regular one, inside the thread's folder for the app,
  and never a hidden file of their home nor one of their sign-ins under another name. Once protection
  is off, nobody reads as them: the app says so and to turn it on again.
- **Stopping**: with systemd, each run is a scope of the bots' account's manager, and a stop kills
  everything in it, children that left the process group included. Without systemd, a stop kills
  the processes that carry the run's name in their environment: a process that clears its
  environment survives until protection is turned off, which stops every process of the account.
  At startup the server stops what its previous run left under the account; it owns its state
  folder (`ServerOwnership`), so those runs are its own. When `yunoo-bots` exists but this
  server's protection is off, the log and `yunoo protect status` say so.
- **Turning it off** ([`deactivation.ts`](../../apps/server/src/protect/deactivation.ts), for the
  command and the app) first asks for the administrator password and, with the root script's
  `check`, whether anything would refuse it: until then nothing changes. An off that then fails,
  or is stopped, while that account is still there leaves protection on, as it was. It stops every
  process of the account, signs it out of Claude Code, Codex and GitHub (as the account, so its
  links lead nowhere else, and naming any sign-in it could not remove), then removes the rule, the
  bots' agents, the account and its group. The sign-ins to Claude Code and Codex wait in
  `/var/lib/yunoo-bots.signins`, which root alone reads, as the account's id may serve another one
  later; they come back at the next activation for the same owner, unless the bots signed in again
  since. GitHub's is taken back after that check and before the rest, as above. How that went is
  said at once, so a later failure doesn't hide it; when GitHub doesn't answer, turning off goes
  on, deletes the key here and says that it may still work. It also works for an owner whose
  account is gone. Its other files stay in `/var/lib/yunoo-bots` and come back with the next
  activation; `yunoo protect --off --delete` erases them, the kept sign-ins too.

[`scripts/protect-trial`](../../scripts/protect-trial) checks all of this in throwaway Debian
containers, with and without systemd, in its own CI workflow, which also runs the real
`yunoo protect` command, and the app's way through polkit, on the throwaway runner.

### On macOS, in trial

Nobody can turn protection on there yet: the command says it isn't available and `setup.turnOn` is
`none`, unless `YUNOO_PROTECT_MACOS_TRIAL=1`, which only the
[`Protect on macOS`](../../.github/workflows/protect-macos.yml) workflow sets. Once on, it holds and
can be turned off without that variable. The scripts are Linux's own text: what macOS lacks or
spells another way comes before it as shell functions of the same names
([`macCommands.ts`](../../apps/server/src/protect/macCommands.ts)). What differs:

- **The account** is made with `dscl`, hidden (`IsHidden`) and numbered below 500, so neither the
  login window nor System Settings lists it. Its number is set last: a record without one was cut
  short, and is made again or removed. Files are in `/private/var/yunoo-bots`.
- **Starting something as the bots** ([`macLaunch.ts`](../../apps/server/src/protect/macLaunch.ts))
  doesn't go through sudo: a program it starts there stays in the owner's login session, with that
  session's services. So root installs a launchd job, `org.yunoo.bots`, in place of the sudo rule:
  launchd starts a process of the bots' in a session of its own for each connection to a socket that
  only the owner may open. The command, its input and its exit code go through that connection, and
  the command ends when the owner's side goes. What the administrator step starts as the bots, from
  the owner's session, runs in a sandbox without that session's services.
- **Stopping** finds a run's processes by the name they carry and by their parents and groups, as
  Linux does without systemd.
- **A project in Documents, on the Desktop or in Downloads** works like any other: only Yunoo, as the
  owner, reads it, and the bots work in their copy.
- **The window** that asks for the password is macOS's own, through `osascript`. No test shows it.

### On Windows, in trial

As on macOS, nobody can turn protection on there: `yunoo protect` says it isn't available and the app
answers `none`, unless `YUNOO_PROTECT_WINDOWS_TRIAL=1`, which only the
[`Protect on Windows`](../../.github/workflows/protect-windows.yml) workflow sets. It checks the
account and its service, then the real command and the server's own code. Once on, it holds and can be
turned off without that variable. What differs from Linux:

- **The administrator step** ([`winSetup.ts`](../../apps/server/src/protect/winSetup.ts)) is one
  consent window of Windows', opened by its own PowerShell. The elevated side runs only the text it
  was opened for, known by its hash. It compiles
  [`winProgram.ts`](../../apps/server/src/protect/winProgram.ts) with the compiler every Windows has,
  in a folder that only administrators write in. It then stops twice for the owner's side, which goes
  on or gives up: `yunoo-allowed`, before anything changes, and `yunoo-ready` once the account answers
  (`yunoo-given` when turning off). What isn't confirmed is undone, and what was cut short is finished
  or undone by the next step.
- **The account**, `yunoo-bots`, is hidden from the sign-in screen and may only run a service: no
  session, no remote desktop, no network sign-in. Its password is random, is written nowhere by Yunoo
  and is known only to Windows, which keeps it for the service. An account of that name that Yunoo
  didn't make is never touched.
- **Starting something as the bots** ([`winLaunch.ts`](../../apps/server/src/protect/winLaunch.ts))
  goes through that service, on a pipe that only the owner and administrators may open. Each run is in
  a job object, which ends all it started, and ends when the owner's side goes. The scripts of the
  bots' agents and of file reading are the service's own code; the others are Linux's text, run by Git
  for Windows' shell, so Git has to be installed for every account. The service runs under the bots'
  account too: it answers nothing that this account asks, but between two runs of the same account
  nothing is a wall, as on Linux. Turning protection off ends them all.
- **Folders** are in `C:\ProgramData\yunoo-bots`. The service gives up the right to pass through
  folders it can't open, which Windows gives every account: a file stays closed to the bots when a
  folder above it is. Programs that ask Windows for a folder's canonical name are refused it then, so
  the bots' git makes no symbolic links, and Codex finds its settings through a link in the account's
  profile.
- **The owner's home** must be closed to the computer's other accounts, as it is by default. When it
  isn't, activation refuses and gives the command that closes it. Yunoo changes no right on the
  owner's folders.
- **What `ROOT_SCRIPT` does elsewhere** is in
  [`winProtect.ts`](../../apps/server/src/protect/winProtect.ts): while the administrator step waits,
  the owner's side puts the agents in, or brings the chats back. An agent's `current` is a junction,
  and the owner alone writes there.
- **Git in the owner's repositories**: the server can't read the rights of a Windows file as it reads
  a mode, so it asks the service whether the bots could write what git obeys
  ([`botsCommand.ts`](../../apps/server/src/protect/botsCommand.ts)). Outside the owner's home, folders
  are often open to every account: git is refused there, with the commands that close the folder. Yunoo
  never runs them. Only rights Windows itself refuses count as closed, on a disk of this computer:
  what can't be known, as for a network drive, is a refusal. What belongs to the bots' account is
  refused whatever its rights are, since its owner can change them. An answer that it is closed is
  kept for a minute.
- **GitHub**: the bots can't sign in to it on Windows yet, so they can't push or follow pull requests.
- **Turning off** ends what runs as the bots, then removes the service, the account, its profile and
  its rights. The bots' files stay for the next activation, unless they are to be erased.
- The disk must be NTFS or ReFS. No test shows the consent window: GitHub's machines don't ask. The app
  has no window of its own for it: it gives the command.
