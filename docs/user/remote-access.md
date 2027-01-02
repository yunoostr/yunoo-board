# Remote access

Drive Yunoo from a browser or another desktop app while your agents run on a host computer or server. The host must stay awake and running while you work. To set up a rented server from scratch, see [Install Yunoo on a VPS](./vps.md).

![The desktop app or a browser reaches the machine that runs Yunoo with Tailscale HTTPS, over the local network, over SSH from the desktop app, or with a public URL or a VPN.](./images/remote-routes.svg)

## Name your environments

Environments use their machine's name. To rename one on every device, choose **Rename…** from its menu in **Settings → Environments**, run `yunoo environment name "Big Box"` on the host, or set `"environmentName"` in its `userdata/settings.json`. Connected devices show the new name right away.

## Pair over a LAN or private network

- **Desktop host**: Enable **Settings → Sharing & access → Network access** (restarts desktop) and create a one-time pairing link.
- **CLI host**: Run `yunoo up --tailscale`, `yunoo up --ssh` or `yunoo up --lan` (background service), or `yunoo serve --lan` (foreground), then run `yunoo pair` to generate a QR code / pairing URL (`yunoo://pair` opens directly in the desktop app). In a terminal, `yunoo up --tailscale` and `yunoo up --lan` end with that QR code and URL; `--yes`, a script and SSH access print none.
- **HTTPS pages**: A page served over HTTPS cannot reach a plain-HTTP host, so use an HTTPS endpoint such as Tailscale HTTPS. For plain HTTP on a LAN, open the direct pairing URL in a browser on that network or pair from the desktop app.
- **Session lifetime**: Paired devices stay signed in while active; sessions unused for 30 days must re-pair.

![On the machine, run yunoo pair, then scan the code it shows. Yunoo opens in your phone's browser, where you can answer your bots.](./images/phone-browser.svg)

### Reach one machine several ways

A host can have multiple routes (LAN, Tailscale, VPN, public URL, SSH). Yunoo automatically learns LAN and Tailscale routes when network access is enabled, connects over the fastest working route, and switches back to higher-priority routes when you return home. Reorder or add routes in **Settings → Environments** (**Add route**).

### Tailscale HTTPS

Join both devices to a tailnet with [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) enabled (on Linux, grant [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission)).

- **Desktop**: Enable **Settings → Sharing & access → Tailscale HTTPS**. In WSL-only mode, sign in to Tailscale on Windows and keep WSL localhost forwarding enabled.
- **CLI**: Run `yunoo serve --tailscale-serve` or `yunoo pair --tailscale` (use `--tailscale-serve-port` if 443 is taken; remove with `tailscale serve --https=443 --set-path=/ off`).

### Balance new threads across machines

With 2+ connected machines, enable **Settings → Environments → Load balancing** (per client) to auto-select a host for new threads in shared projects. Set each machine to **Prefer**, **Normal**, **Less often**, or **Manual only**.

### Machines that are often offline

Yunoo learns which machines stay online. A machine that is online less than 22 hours on most days, such as a laptop, counts as often offline after two days of use. While another machine is connected or connecting, Yunoo loads without waiting for it and does not report it as failing to connect. Load balancing picks it only when no other machine can take the thread, also while it is online. There is no setting.

## Desktop-managed SSH

In the desktop app, open **Settings → Environments → Add environment → SSH** and enter a host or SSH alias (e.g. `user@example.com`). Yunoo downloads its runtime to `~/.yunoo/runtime` on the Linux or Apple Silicon macOS host, starts or reuses a server, and manages port forwarding automatically.

- Provider CLIs must be on a non-interactive login shell's `PATH` (check with `ssh user@example.com 'sh -lc "command -v claude codex"'`).
- For 2FA/Duo hosts on macOS/Linux, enable SSH `ControlMaster` in `~/.ssh/config` and open a terminal SSH session first.
- Revoke unused SSH sessions in **Settings → Sharing & access** or `yunoo auth session revoke <id>`.
- If you open the Yunoo app on the host itself while a server started over SSH uses the host's default Yunoo home, the app stops that server and uses the home, and the SSH environment reconnects to the app's server. This interrupts work running on that server. A server from a newer Yunoo version is left running, and the app explains how to stop it.

## Browser on a remote environment

Browser tabs belong to the host environment so you and your agents share them from any device.

- **Streaming & local loading**: The web app streams tabs from the host. In the desktop app, tabs you open for a remote environment load locally while routing `localhost` requests to the host over the **preview tunnel** (so element picker and annotations work locally).
- **Port forwarding (desktop)**: Forward any remote host port to your local `localhost` via the thread's **Servers** list or **Forwarded ports** in the command palette (`Cmd/Ctrl-click` forwards and opens in your browser).
- **Disable preview tunnel**: Turn off **Settings → Sharing & access → Preview tunnel** on the host (or via [managed policy](./managed-policy.md#other-capabilities)) to disable port forwarding (streamed tabs continue working).
- **Take control**: Click **Take control** before typing into an agent's tab, and release control when done.
- **Local servers**: Yunoo lists listening ports from your terminals and agents as `http://localhost:<port>` (set a script's **Preview URL** for HTTPS or subpaths). Disable discovery with `YUNOO_PORT_DISCOVERY=0`.

### Browser host setup

The first server browser tab downloads ~120 MB headless Chromium (shared with [HTML renders](./html-renders.md)). On Ubuntu 23.10+ or minimal Linux containers, run the one-time setup command on the host:

```sh
sudo yunoo browser setup
```

This installs an AppArmor profile for Chrome's sandbox plus missing libraries and fonts. Never run the Yunoo server as root (Chrome's sandbox rejects root); if sandboxing is impossible on your host, set `YUNOO_SERVER_BROWSER_SANDBOX=0` in the server environment and restart.

## Link another environment

Link two Yunoo machines (beta) so agents on one can launch, message, delegate to, and manage threads on the other.

1. Enable **Settings → Labs → Linked environments** on **both** machines (or `"linkedEnvironmentsEnabled": true` in `userdata/settings.json`).
2. On the source machine, open **Settings → Environments → Linked environments → Link** (or drag from one machine's `+` to another on the Environments map, or run `yunoo environment link <address> --pairing-code <code> --access <mode>`). Use **Link several…** or `--from <file>` for batch linking.
3. Links are one-way (tick **Also link … back** for two-way) and do not chain. Links expire after 30 days of inactivity and can be revoked in **Settings → Sharing & access** or **Forget**. If you link a machine again with a new code, Yunoo closes the previous access once the new one works, and keeps the previous one if it does not. A machine that is off at that moment is asked again later. If its address has changed, revoke the previous access there yourself. While a workflow step or a delegated task runs there, Yunoo normally keeps it: it is not started twice, and it can still be stopped. For this, that machine must recognize yours over the new link. If it cannot, new tasks still go there and can be stopped, but a task from the previous link can only be stopped on that machine, and one whose reply was lost may start twice. A workflow step waits or pauses instead. To recognize yours, both machines need an up-to-date Yunoo and a correct clock, and the link must use the machine's Tailscale address or a local address, such as an SSH tunnel you trust: through a reverse proxy of your own, the step or task is not found again. With a Tailscale address, Yunoo must also be able to run the `tailscale` command on the machine you link to.

- **Access boundary**: Agents never get more permissions on the target than the link's access level or their own thread mode. Below Full access, linked agents can only modify threads they started and skip project setup scripts. A bot that one of them writes to is limited the same way.
- **Stopping a step there**: If the machine is off or refuses, the step says that the bot may still be at work there and Yunoo asks again by itself; for an automation, or a workflow that it started, your Inbox says it too after a minute. A **read-only** link cannot stop a step, even one that Yunoo started: link again with more access, or stop the bot on that machine, then choose **The bot has stopped, close the step** in the Inbox. For a workflow, the step has the same choice on its run in Automations: **The work has stopped, close the step**. Yunoo then no longer asks that machine to stop it. If the bot may be starting there at that moment, Yunoo says so and leaves the step open: try again in a minute. Stopping a step also stops the tasks that its bot delegated on that machine. When in doubt, Yunoo stops nothing: if you wrote in the step's exchange, it goes on with all its tasks. A delegated thread that you wrote in, a task that the bot gave to yet another machine and a turn that the step did not start go on too. While one of these is at work, the step says to look at the thread there, and you stop the bot on that machine if you want to. The same goes for a step that reaches its time limit: it pauses instead of cutting your exchange. A machine with an older Yunoo cannot tell whose turn it is, or leaves the delegated tasks at work: update it.
- **When that machine restarts or goes off**: A bot's step waits for its machine and goes on once it is back. After a restart, the bot normally takes its work up again by itself. If it does not, for example because it was waiting for your answer, the step pauses and names the machine: choose **Resume** to go on in the same thread, where the bot is asked to check what is already done. If that thread is gone or has had another turn since, Yunoo adds nothing to it and says so; resuming then starts the step over, so look there first. The 24 hours to answer a bot's question do not count the time its machine could not be reached. A machine out of reach for more than 7 days in all during a step pauses it too, even if it was already off when the step was to start, and **Resume** then waits up to 7 more days. If Yunoo asks the bot to correct its result, that does not start the 7 days again. Time when Yunoo itself is stopped counts too if the machine was already off. But Yunoo pauses the step only after an hour of trying the machine, counted from Yunoo's restart or from the machine's last answer. A workflow step written to go on after a failure (`agent.try`) does so for a machine out of reach only when nothing was sent to it; otherwise it pauses too, so look there before you resume.
- **A bot's memory**: Each bot reads its saved notes again in its other tasks. Below Full access, a step sent from a linked machine to one of your bots cannot save notes with the bot's memory tool, and neither can its subagents, a copy of its thread or a bot that it writes to: the bot is told so, and still reads its notes. With Full access it can. This limits Yunoo's tool only: what the bot's own commands can change on your machine depends on the step's access mode, as for any agent.
- **Delegation**: Agents can target a linked machine with `delegate_task`, or ask you to link an unlinked machine via an in-thread approval card.

### Read a linked machine's threads

Open a delegated task or thread link on a linked machine to follow it live (read-only) in the right panel without pairing your client directly. Click **Connect to interact** to pair and take action (one-click if the link has Full access and you can manage access). Files, images, and HTML renders stay on the remote machine until you connect directly.

### Continue a thread on another machine

A thread can move to a linked machine with its conversation and its code: commits you have not pushed, uncommitted edits and new files. Choose **Continue on another machine** from the thread's menu or the command palette, then pick the machine. The thread has to be idle.

You can also tell the agent to move it, for example "I need to wrap up, move this to my VPS". The agent can only ask: a card in the thread lets you pick the machine and confirm, or decline. Once you accept, the agent finishes its reply, then the thread moves and picks up where it said it would. Sending a message before then cancels the move.

If you choose a machine this app is connected to and it still needs a link, you can set up that link from the move card. If the project is missing, choose **Add project and move** to clone it on the destination as part of the move.

The thread continues there in a new worktree of the project with the same repository, and the copy here becomes read-only with a way to open it there. Scheduled tasks that send to the thread stay on this machine and turn off the next time they run, so create them again on the other machine. Ignored files such as `.env` stay behind, and a move larger than 50 MB asks you to push the branch first. A long conversation arrives with its most recent messages. Submodules are checked out on the other machine from their remotes according to its worktree submodule setting (a move with uncommitted submodule or parent gitlink changes is refused if that setting is **Skip** - commit the parent gitlink change or choose another submodule setting on the other machine), so commit and push any changes inside a submodule first; run `git submodule init -- <path>` there if you later run Git submodule commands in the moved worktree.

If the other machine's branch has commits this one lacks, the move is refused and nothing changes on either side. A thread whose folder is not a Git repository with at least one commit cannot move.

Update Yunoo on both machines before moving a thread with Git LFS files or subagent branches. Stage any renames, copies or deletions of LFS files before moving. Commit and push new or changed LFS content first. LFS files inside a submodule cannot move.

Git LFS files arrive as pointers. To download their contents, the other machine needs Git LFS installed and a trusted LFS endpoint. If the agent cannot verify the endpoint, it will ask you to confirm it before downloading.

Let subagents finish or stop them before moving. Their threads stay on the original machine. The conversation brings their tasks and last reports, with shorter summaries for older tasks when space is limited.

If a subagent’s separate checkout has only pushed commits that the thread’s branch lacks, the report gives the remote commit. Unpushed work travels as a branch named `yunoo/moved/…`. Its last commit includes any uncommitted changes. If the staged version differed, the preceding commit preserves it. These branches travel with the thread on later moves. The report lists work left behind, for example when a checkout contains unpushed LFS files or the bundle would exceed 50 MB.

Over a link with less than full access, the thread arrives limited the way that link's delegated work is: it runs at most in the link's mode, and its agent cannot change your other threads there or use that machine's links. Moving it from an app that is also connected to the other machine lifts this. Otherwise open the thread there and choose **Make it a normal thread**.

## Manage or revoke access

Manage pairing links and active client sessions in **Settings → Sharing & access** or via `yunoo auth --help`.

- **Scoped tokens**: Pass `--scope <scope>` (repeatable) to `yunoo pair`, `yunoo auth pairing create`, or `yunoo auth session issue` to restrict permissions (e.g. `orchestration:read`, `source-control:write`, `filesystem:read`, `filesystem:write`, `terminal:operate`). Re-pair with a fresh link to change an existing client's scopes. A client that can only read sees Git status only for the folders of your projects and their threads, and pull requests, a Git host's issues, and private images and videos only from your projects' repositories. It still reads every issue of a connected Linear workspace or Jira site.
- Treat pairing URLs and codes as passwords - never paste them into logs or screenshots.

## Desktop app as a remote only

Switch off **Settings → Environments → Local environment** in the desktop app to run with no local server, WSL backend, or incoming connections while continuing to drive remote hosts (if a local background service uses the same Yunoo home, **Open in** still works locally).

## Troubleshooting

From a phone, check first that the machine is awake and, for a plain-HTTP address, that the phone is on its network. After 30 days without use, pair again: run `yunoo pair` on the machine and scan the code.

When a connection fails, open **Settings → Environments**, select the environment, and choose **Details** to see which step failed. See [Outside agents](./outside-agents.md) for MCP connections.
