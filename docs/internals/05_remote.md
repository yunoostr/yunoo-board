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
  Stopping the run is asked for again until the target answers.
- **A key, not a name, says that a new link is the same environment.** Linking again gives a new
  session. An environment id or name is public, so neither proves anything. The linking side holds a
  P-256 key ([`PeerLinkIdentity`](../../apps/server/src/peer/PeerLinkIdentity.ts), a secret like its
  link tokens) and proves it once per link on `/api/peer-link/identity`: a DPoP proof for that
  address and that link's token, taken once, also after a restart. The receiving side
  ([`LinkRequesters`](../../apps/server/src/auth/LinkRequesters.ts)) ties a live session to one key
  for good and names the requester after the first session that proved it.
  - Only the workflow engine's calls use that name. A start sent again finds the thread it opened
    over an earlier link, and the engine may send to its own steps (`workflowRun`) and stop them,
    also when the new link has less access. Every other tool and caller stays within its link.
  - An engine's call waits for the proof's answer. Sent before, it would open a second thread.
  - A refused proof, or a target without the `linkRequester` capability, leaves the link as it was
    before keys: a new link is a new requester. So does a clock more than five minutes off.
  - A lost or damaged key is replaced and the links go on. What older links started is then no
    longer found over a new one.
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

## Access and process ownership are separate

- Tailscale supplies an endpoint for normal pairing; auth remains the environment's responsibility.
- [SSH cleanup](../../packages/ssh/src/tunnel.ts) stops a remote server only if the launcher started
  it; a server discovered already running must survive client disconnect.
- Remote servers outlive client releases. Clients negotiate features via advertised capabilities
  rather than assuming version parity.
