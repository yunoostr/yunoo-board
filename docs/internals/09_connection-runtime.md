# Connection runtime

Web, desktop, and mobile share one connection owner per environment in `packages/client-runtime`.
Platform code supplies storage, credentials, network signals, and lifecycle events; React views
consume the runtime. Keeping retry and session ownership here prevents competing reconnect loops.

## One transport retry owner

- The [supervisor](../../packages/client-runtime/src/connection/supervisor.ts) is the sole owner of
  transport retries. Endpoint resolution and opening an RPC session are single attempts. Transient
  failures use jittered, capped exponential backoff that resets only after a connection stays up;
  offline and auth failures wait for an explicit wakeup.
- Within an attempt, a descriptor or ticket request that hangs is sent once more after 2 seconds, and
  the first success wins (`hedgeIdempotentRequest`). Never hedge a request that spends a one-time
  credential, such as a pairing code.
- Foregrounding, network changes, explicit retries, offline reports, and a request the socket
  leaves unanswered probe the established session rather than blindly reconnecting (OS offline
  reports are often wrong, especially for loopback). Only a failed probe replaces the socket, with
  two exceptions: a socket that died while a phone was suspended gives no close event, and a late
  answer looks the same on a slow socket as on a dead one. So a mobile resume, and an unanswered
  request whose host still answers HTTP, connect a replacement beside the socket, and whichever
  answers first wins. There is one replacement at a time, it closes at the socket's next frame, and
  after a late answer the next one waits longer. A network change, a mobile resume or a retry drops
  a replacement started for a late answer, since the network it is connecting over may be gone. A
  cut that gives no such signal leaves it to its own timeout. A request under way on a socket that
  is replaced loses its reply, and is not sent again unless its own operation does so. On mobile, a
  passed probe also keeps shell and thread subscriptions as they are: a socket that answers it
  has delivered every earlier update.
- A refusal stops the retries, with one exception: when another saved address was only out of reach
  and its own access was not refused (`otherRouteUnreachable`), the connection stays `blocked` and
  shows the refusal, but tries again on the usual backoff without publishing `connecting`. A
  refused SSH access never does: each try could ask for a password again.
- Android stops JS timers while the app is in the background (iOS runs them only during its short
  background grace). Pings, debounces, and periodic checks go quiet there, so anything that must
  reach a host as the app backgrounds is sent from the AppState event, not behind a timer.
- The [registry](../../packages/client-runtime/src/connection/registry.ts) scopes connections by
  environment. An involuntary disconnect keeps the registration and cached projections; explicit
  removal closes the scope and clears credentials, caches, and drafts.
- The web app has no sign-out button: its own server stops accepting the browser's session. The
  next page load finds out, and so does an open tab
  ([signOutDetection.ts](../../apps/web/src/state/signOutDetection.ts)): a refused connection only
  makes it ask the auth gate again. [signOutCleanup.ts](../../apps/web/src/state/signOutCleanup.ts) then
  clears that environment's caches in every open tab, and `yunoo:signed-out` in localStorage keeps
  all tabs from saving more until the browser is paired again. Settings and unsent drafts stay.
  Only the tab that heard it from the server writes the marker; the others read it before they
  erase, so a tab that is late does nothing once the browser is paired again.
  Anything new that keeps the account's data in the browser must check that marker before it writes.
- A paired machine can end this device's access too. Only its own typed refusal counts
  (`session_revoked` or `session_expired`, read by `endedSessionCause`), never an outage, a proxy's
  401 or a missing permission. Whoever sent the token marks that saved credential as `ended`, and
  only if it is still the saved one, so a refusal that is older than a new pairing ends nothing.
  Once every credential of the machine is marked, the registry stops writes
  ([endedAccess.ts](../../packages/client-runtime/src/connection/endedAccess.ts)), clears the
  caches, then drops the token; a cleanup cut short finishes at the next start. A tab judges by the
  addresses it knows: one that has not seen an address added in another tab keeps clearing that
  machine's cached copies until it is reloaded, and they download again. The machine stays
  listed with the reason, and settings, drafts and unsent work stay. SSH machines pair again by
  themselves first. Anything new that caches a machine's data outside `EnvironmentCacheStore` must
  check `isEnvironmentAccessEnded` before it writes.

## HTTP authorization vs. socket lifetime

RPC sockets authenticate at upgrade, while HTTP requests pull current credentials from the
[authorization service](../../packages/client-runtime/src/authorization/service.ts). Never tear down
a healthy socket because an HTTP refresh failed—renewal failure belongs to the HTTP operation. Live
sockets whose access token nears expiry renew in place on the same session so open conversations are
not interrupted. Session listings retain unrevoked connected sessions after credential expiry so
active connections stay manageable without extending the credential's lifetime.

## Transport health and data freshness are separate

- An open socket does not mean the environment is usable. The RPC session waits for initial server
  configuration, and shell and thread subscriptions maintain their own sync state. Never label a
  failed subscription "reconnecting" when the transport is healthy.
- Cached projections stay readable offline, but must never imply a live connection or overwrite
  newer live data on reconnect.
- **Shell snapshots are intentionally partial.** Servers omit idle subagent children and older
  settled threads on demand; left-out rows load via thread-family, shelf, and search queries. A
  missing shell row therefore never proves a thread is deleted—code that deletes data or worktrees
  on absence must verify with the family or server first. Clients commit a cursor after each
  delta, so the shell stream sends a live child row only after every row its walk to a listed
  ancestor meets. Each row keeps its own event's sequence. When the stream cannot show that the
  client holds a chain (a dormant chain wakes, or a resumed stream has not sent it), it sends an
  authoritative snapshot in place of the child. A resumed stream trusts only the root.

## Machines that are often offline

- A server measures its own uptime and sets
  [`alwaysOn`](../../packages/contracts/src/environment.ts) on its descriptor. `false` marks a
  machine that is often offline, such as a laptop. Clients read it from the cached server
  configuration, because the answer matters most while the machine does not answer.
- Code that waits for every environment, or reports one that fails to connect, must skip an
  `alwaysOn: false` machine that is connecting or retrying, as long as another machine is
  connected or can connect. Treat an absent value as always on. Blocked connections (sign-in,
  version), a device that is offline itself, and environments the user opened stay as they are.

## Subscriptions, caching, and mutations

- [Thread detail](../../packages/client-runtime/src/state/threads.ts) separates subscription
  lifetime from cache lifetime: mounted consumers share one live stream (stopping when the last
  unmounts), while a short-lived cache retains state and its replay cursor for fast back navigation.
- Commit cached state and replay cursor together only after an update completes. Cancellation must
  not advance the cursor past applied data, and an old scope must not overwrite a newer scope's
  cache.
- Client mutations use `createEnvironmentRpcCommand`. Protected methods are declared in
  `CLIENT_GUARDED_RPC_SCOPES`, and the UI gates on `permissionAtom` while the server stays
  authoritative. Raw RPC clients stay inside `rpc/`.
- Durable subscriptions follow replacement sessions automatically. Reconnection never auto-replays
  mutations—retry and idempotency belong to each operation.

## The demo environment

- "Try with demo data" saves an environment like any other, under the fixed id of
  [`demo/environment.ts`](../../packages/client-runtime/src/demo/environment.ts). The driver
  answers it with an in-process session ([`demo/session.ts`](../../packages/client-runtime/src/demo/session.ts)):
  a real RPC client over the no-serialization protocol, served by handlers that read a scripted
  [scenario](../../packages/client-runtime/src/demo/scenario.ts). Screens therefore run unchanged.
- Nothing about it may leave the device: its HTTP requests fail before any fetch, its address uses
  the never-resolving `.invalid` domain, the supervisor ignores offline reports for it as for the
  primary, and push registration is a no-op.
- [`demo/methods.ts`](../../packages/client-runtime/src/demo/methods.ts) lists the RPCs it answers.
  The others fail as an unknown method, and the permission of a command among them is refused. Serve
  what a screen needs, or add the page to `HIDDEN_IN_DEMO` in
  [`demo.logic.ts`](../../apps/mobile/src/state/demo.logic.ts), which leaves it out of the lists
  while the demo is the only enabled environment.
  [`demoScreens.test.ts`](../../apps/mobile/src/demoScreens.test.ts) walks the source from the first
  screen and fails when a page the demo can open asks for anything else.
- The scenario lives in memory for the app's lifetime and starts over when the demo is added again.
