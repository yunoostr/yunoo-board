# Remote architecture

Each connection joins a client to one environment over HTTP and WebSocket. Direct access, Tailscale,
and SSH change how the client reaches the server; they do not introduce a different execution model.

## Identity is independent of the route

- An environment keeps its ID across restarts and endpoint changes. Repository identity can
  correlate clones across environments (preferring `upstream` for PR features, grouping forks by
  `origin`), but work never silently crosses environments.
- [Environment ID initialization](../../apps/server/src/environment/ServerEnvironment.ts) publishes
  atomically and retains repair state so concurrent initializers choose the same winner; do not
  sweep that recovery state as temp cleanup.
- **Routes are untrusted hints.** Only the connecting client can prove reachability. Never fall back
  to loopback when a shareable endpoint is unavailable (loopback names the client's own machine).
  Verify a direct or learned route answers as the expected environment before sending credentials,
  and never let a token paired over HTTPS downgrade to plain HTTP.
- Pull request routing trust covers the saved route set: adding or changing a route revokes trust;
  reordering does not.

## Peer links

A [peer link](../../apps/server/src/peer/PeerLinks.ts) lets one environment's agents work in another
by signing in to the target's `/mcp` as an ordinary OAuth client (`yunoo-peer-link`). The receiving
side lists and revokes it in Sharing & access like any other session, and owns its expiry/renewal.

- **Mode ceilings always narrow.** Forwarded calls carry the calling agent's modes in
  `yunoo-mode-limit`, which the receiving `/mcp` can only intersect downward with the link's approved
  access.
- **Non-full-access links are fenced by `linkOrigin`.** Threads launched by a peer link (and their
  derived forks, subagents, spawned threads and tasks opened by bot mail) carry an immutable
  `linkOrigin` stamp enforced in
  shared access rules ([`mcp/linkOrigin.ts`](../../apps/server/src/mcp/linkOrigin.ts)). Below full
  access, linked work can mutate only threads with the same origin, cannot touch projects, settings,
  scheduled tasks, or further links, and skips project setup scripts and worktree layout commands
  (in a project that declares a layout, a worktree launch or handoff for such a thread fails;
  restoring a missing folder brings back plain checkouts). Full-access links are not fenced because
  their agents already run as the receiving OS user. Being unfenced only answers who asked: a
  layout command still runs only with a person's approval of its text, and for an agent only from
  a thread in Full access, both checked in
  [`TaskFolders`](../../apps/server/src/workspace/TaskFolders.ts) at every run.
- **A thread opened by a message keeps the link's limits.**
  [`BotMail`](../../apps/server/src/bots/BotMail.ts) gives the recipient's thread its sender's
  `linkOrigin`, read at each delivery, so also for a held message the owner lets go. Below full
  access, a bot answers only messages from its own link's work, adds no project to another bot, only
  reads this environment's issues, and leaves the merge of its pull request to the owner.
- **Namespace idempotency keys.** All callers on the linking side share one session on the receiving
  side, so idempotency keys must be hashed with the caller's namespace before forwarding.
- **A workflow step can go to a bot of the target.** `yunoo_thread_launch` takes `botId` only from a
  linked environment's workflow engine, which says so in `yunoo-workflow-engine`, and refuses it from
  anyone else. `PeerForwarding` refuses every `unadvertised` field. The thread is the bot's own: its
  projects, model and protection, with the strictest of its permissions, the step's mode and the
  link's access. A target without the `linkedBotThreads` capability does not know `botId`, so the
  step is refused before anything is sent. While the target is off the step waits with no limit, that time
  does not count toward its own, and the same idempotency key finds a launch whose reply was lost.
  Stopping the run is asked for again until the target answers. The target decides what is the
  step's (`ownTurnOnly`): its turn, the turns that a restart or a task's result continued it in, and
  the tasks they delegated. In doubt it stops nothing: once a person wrote in one of those turns it
  leaves them and all their tasks, and it always leaves a delegated thread that a person wrote in and
  a task on a third machine. While some of that is at work it answers `not_own_turn`.
- **A key, not a name, says that a new link is the same environment.** Linking again gives a new
  session. An environment id or name is public, so neither proves anything. The linking side holds a
  P-256 key ([`PeerLinkIdentity`](../../apps/server/src/peer/PeerLinkIdentity.ts), a secret like its
  link tokens) and proves it once per link on `/api/peer-link/identity`: a DPoP proof for that link's
  token, the environment it means to reach and the address it uses, taken once, also after a restart.
  The receiving side
  ([`LinkRequesters`](../../apps/server/src/auth/LinkRequesters.ts)) ties a live session to one key
  for good and names the requester after the first session that proved it.
  - Every linked call uses that name, so a start or a delegated task sent again finds the thread it
    opened over an earlier link. The engine may send to its own steps (`workflowRun`) and stop them,
    also when the new link has less access. An agent may stop what earlier links started, within the
    new link's access, and the tasks its own thread delegated whatever that access is, unless it is
    read-only. Every other change stays within the link that started the thread, also a thread move
    sent again: it is refused, not done twice.
  - An engine's call waits for the proof's answer. Sent before, it would open a second thread.
  - An agent's call is never held back for it, so a check that never ends stops no delegation. Over a
    link made again (`made_again`), one with a `clientRequestId` asks for the proof and waits 3
    seconds at most, then goes without. Until the key is proven, what earlier links started is out of
    its reach: a request sent again runs twice, and a stop is refused.
  - A request taken before its session proved the key is noted in `link_requests_before_key` for 30
    days. Sent again after the proof, it keeps that session's name, so it still runs once.
  - Known limit: a request whose reply was lost just before the target updated to a version with this
    can run twice when it is sent again.
  - The receiving side takes a proof only for an address it knows as its own, whatever the request's
    headers say ([`PeerLinkAddresses`](../../apps/server/src/peer/PeerLinkAddresses.ts)): its current
    Tailscale name or IPv6 address on the port it listens on, or an https port whose root a
    background Tailscale Serve sends to the IP address and port it answers on locally, such as
    `127.0.0.1:3773`. A Serve to `localhost:<port>`, which may be another program's, or one that runs
    in the foreground is refused. It asks the `tailscale` command when a proof needs it.
  - A Tailscale that did not answer (too slow, failing, unreadable, not up yet) is no refusal: the
    route gives a 500, and the engine sends nothing and asks again. A refusal would give the link a
    name of its own for good. Without the command, or the right to use it, asking again changes
    nothing, so the proof is refused.
  - Known limit: it does not know the address of a proxy of your own, so it refuses proofs made for
    one, and that link works as before keys.
  - Known limit: a local address (`localhost`, `127.0.0.1`, `::1`) says nothing about which machine
    answers. It is taken when the connection comes from the machine itself with no sign of a relay,
    so it rests on trust in that machine and in the tunnels that end on it.
  - A refused proof, or a target without the `linkRequester` capability, leaves the link as it was
    before keys: a new link is a new requester. So does a clock more than five minutes off.
  - A lost or damaged key is replaced and the links go on. What older links started is then no
    longer found over a new one. A key that cannot be read may be intact: it stays, and the engine
    sends nothing until it can, so the run pauses if that lasts.
- **A new link closes the access it replaces.** [`PeerLinks`](../../apps/server/src/peer/PeerLinks.ts)
  first makes a call with the new access. If the target does not take it, the old link stays as it
  was and the new access is closed. Otherwise one transaction swaps the link and notes the old access
  in `peer_links_to_close`, which is then closed at the addresses it was used on, never at a new one.
  - A target that is off, or a server stopped in between, is asked again at start and every five
    minutes until the access is closed or expires. No other access is touched.
  - A call already on its way still gets its answer. One that leaves with the closed access is refused
    with a 401 before it does anything, and is sent once more with the new one.
  - Known limit: when the target has moved and no longer answers at the old address, the old access
    lasts until it expires.
  - Known limit: a server killed between the target's answer and its own note does not know the new
    access. It stays listed on the target until it expires or is revoked there.
- **A step the target may still run is said, not guessed.** What cannot be found over a link has two
  cases, in [`WorkflowAgentLinks`](../../apps/server/src/workflows/WorkflowAgentLinks.ts):
  - **Start.** Each start is noted in `workflow_steps.sent_json` before it leaves, with its link and
    the name the target gave this environment. Without an answer, it is sent again only over the same
    link, or one with the same name. Otherwise the run pauses (`maybeStarted`), also for a step that
    handles its own failures: resuming starts a second agent, which is a person's call. If the target
    knows the name again by then, the first start is asked for instead. A start from before these
    notes counts as gone over a link older than its run.
  - **Stop.** Cancelling a run stops each of its starts that has no answer, also when the step has
    failed or gone on since. A target that is off, refuses, or does not know who asks has not
    confirmed the stop. The step says so with the machine's name (`mayStillWork`), and after a minute so does the Inbox, for
    an automation or a workflow that one started. A target that does not answer is asked again every 30 seconds; one that refused,
    every hour or as soon as the link is made again. It ends once the target confirms, or the owner
    says that the bot has stopped, in the Inbox or on the workflow's run (`workflows.sayStopped`).
    That closes the step at once, and only while it is in doubt. Their word is about what they could
    know: while a launch of that step is in flight, or until its latest turn was asked to stop once,
    it is refused (`WorkflowStepStartingError`) and nothing is kept of it. A stop that leaves after the cancel, or for a start without an
    answer, is late: a person may be in that turn by then. It carries `ownTurnOnly`, and the target
    checks under the thread's lock that the launch or the message (found by its request) opened the
    turn, and that no person wrote in it. The message that opened a turn is the first one the turn
    got, not its `userMessageId`, which a message that restarts the turn replaces. Otherwise it stops
    nothing and answers `not_own_turn`. The step then says that a person has to look there
    (`notAsked`), and the target is asked again until that turn has ended, which it answers with the
    turn's own status. A target without the `ownTurnStop` capability would ignore the field, so it is
    not asked. The stop at the cancel itself, of a turn already known, is not checked.
    A start without an answer stays noted (`earlier`) when another goes after it, and the step is over
    once all of them have stopped.
  - Known limit: a read-only link stops nothing, not even the engine's own steps. A new link with more
    access that proves the same key finds and stops them.
  - Known limit: a link refused at first keeps the name its first work was started under, also once
    it proves the key. A later link still stops that work by its thread, but a start without an answer
    is then not found: it pauses.
  - Known limit: a copied Yunoo folder carries the key, as it carries the link tokens. Both copies
    are the same environment to the machines they link to.
- **Clients read linked threads as standard thread streams.**
  [`PeerThreadRelay`](../../apps/server/src/peer/PeerThreadRelay.ts) proxies the same stream format
  read-only so there is no second transcript schema to maintain.

## Hosted web is a client

The hosted web app stores its connection catalog in the browser and connects directly to each
environment without proxying traffic. A [hosted pairing URL](../../apps/web/src/hostedPairing.ts)
puts the backend target in the query and the pairing secret in the URL fragment so the secret never
reaches the hosted origin, then strips it from history.

## Desktop previews tunnel loopback

A desktop webview for a remote environment keeps `localhost` URLs and tunnels loopback connections
through `/api/preview/tunnel` on the environment's own origin:

- **Fixed SOCKS5 proxy, not PAC.** Chromium ignores PAC scripts for loopback hosts. Use a fixed
  proxy that routes only loopback through the tunnel (excluding link-local addresses) and never
  falls back directly—a failed or disabled tunnel must error rather than silently load the
  reviewer's own localhost.
- **Media tickets and local-owner check.** Desktop main holds no environment credentials, so the
  renderer supplies a media ticket per connection (also tracking route switches). Because Chromium
  cannot authenticate to SOCKS5 and a forwarded port is a plain local port, on Linux and macOS both
  listeners serve only connections the system attributes to the current OS user (`/proc/net/tcp`
  on Linux, `lsof` on macOS), and a connection whose owner cannot be read is refused. On Windows
  the listeners do not check the owner.

## The door to the Internet

An automation's webhook address answers the owner's own devices only, until they open it to the
Internet. [`PublicDoor`](../../apps/server/src/publicDoor/PublicDoor.ts) then runs Tailscale Funnel
for as long as an open address can take a call:

- **A server of its own.** Funnel makes a whole port public, so it never points at the server the
  devices use. [`publicListener`](../../apps/server/src/publicDoor/publicListener.ts) listens on
  loopback, knows only the open addresses under `/api/hooks/`, and answers the same empty 404 to
  anything else: another path, an address that is unknown, closed, private or turned off by hand.
  It has its own limits on connections and time, and counts calls apart from the devices'.
- **A second lock.** While an address is open, the main server answers 404 to any request with
  `Tailscale-Funnel-Request`, which Tailscale sets on what comes from the Internet. No address opens
  while Tailscale already makes the main server public, and the door closes if it does so later.
- **Nothing permanent in Tailscale.** `tailscale funnel` runs in the foreground, and what it set goes
  with its process. A [guard process](../../apps/server/src/publicDoor/funnelGuard.ts) ends it when
  the server goes, `kill -9` included. If the guard is killed instead, the server ends the command
  and opens the door again. Yunoo never runs `off` or `reset`, which could remove what others set,
  and only ends the process it launched, known by its PID and start time.
- **A copy opens nothing.** The port, the process and the addresses its owner opened are in
  `public-door.json` beside the database, which counts only in the folder where it was written
  (path, inode and creation time). Before anything opens, an address that is open in the database
  and not in there closes, with its agreement and a line in its history: the database was copied,
  moved, or put back from an older backup. The file also says whose calls need no signature: an
  agreement that is only in the database is taken back, and its address closes unless calls are
  signed. The file is written before an address opens and after it
  closes. A restart or an update of Yunoo closes nothing. A clone of the whole disk looks the same,
  and is not told apart.
- **The port stays.** 8443, else 10000, never 443. Services were given the address with its port, so
  if another app takes it later the door stays closed and says so.
- **Unsigned calls need the owner's agreement.** It is stored beside the address, not in the graph
  bots propose. Publishing a version that no longer checks signatures without it, or no longer
  starts on a call, closes the address in the same transaction. The web app says so before, from
  `Automation.internet`, and recalls the agreement when the owner accepts a bot's proposal.
- **Screens follow the server.** The door's subscription carries its state and every open address
  (`AutomationInternetDoor.addresses`): the state alone does not move when another address already
  keeps the door open. One function, `learnAddress`, decides what a screen knows: the last thing the
  server said, until an answer is lost or the connection is. Only the server lifts that doubt, and
  the screen asks again on each new connection.

Yunoo asks for Tailscale 1.102 or later: before it, a request from the Internet could keep
`tailscaled` busy for good.

## Access and process ownership are separate

- Tailscale supplies an endpoint for normal pairing; auth remains the environment's responsibility.
- [SSH cleanup](../../packages/ssh/src/tunnel.ts) stops a remote server only if the launcher started
  it; a server discovered already running must survive client disconnect.
- Remote servers outlive client releases. Clients negotiate features via advertised capabilities
  rather than assuming version parity.
