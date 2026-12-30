# Install Yunoo on a VPS

Run Yunoo on a rented server so your bots keep working while your computer is off. This page goes from a fresh server to your first thread.

## Before you start

- **A server** running Ubuntu 24.04 or Debian 12, on x64 or arm64. 4 GB of RAM is recommended.
- **A public IPv4 address.** The install downloads from GitHub, which does not answer over IPv6 alone.
- **SSH access** to the server, as `root` or as a user that can use `sudo`.
- **A [Tailscale](https://tailscale.com) account** (the free plan is enough) is recommended. It is the safest way to reach the server from your apps. Install Tailscale on the server before step 1, as described there.

## 1. Install

If you use Tailscale, install it on the server first, as `root`, so the `yunoo` user can manage it later (the `yunoo` user has no `sudo`):

```bash
curl -fsSL https://tailscale.com/install.sh | sh
tailscale up
```

Then connect to the server as `root` and run:

```bash
curl -fsSL https://code.yunoo.dev/install.sh | sh
```

Yunoo does not run as `root`, so the script asks:

```
Create a user named yunoo and install Yunoo there? [Y/n]
```

Answer `Y`. It creates the user `yunoo`, closes its home folder to other accounts, copies the SSH keys of `root` to it, turns on lingering so Yunoo keeps running after you log out, makes `yunoo` the operator of Tailscale when Tailscale is installed, and installs Yunoo as that user. Without a terminal, set `YUNOO_CREATE_USER=1` to skip the question.

Once Yunoo is installed, it asks whether to protect your apps:

```
Protect my apps? [Y/n]
```

Answer `Y` to create a hidden account for your bots: they keep your projects, but only use the apps you give them, even in Full access. It downloads Claude Code and Codex for them, and ends with the commands to connect Claude, Codex and GitHub for your bots. See [Protect your apps](./bots.md#protect-your-apps). If it doesn't go through, Yunoo stays installed and works without it.

Then it asks:

```
Set up Yunoo on this server now? It installs the background service and pairs your apps. [Y/n]
```

Answer `Y` to go straight to step 2. If you answer `n`, connect as `yunoo` and run `yunoo up` when you are ready.

At the end, the script prints how to connect next time:

```
Next time, connect as yunoo: ssh yunoo@<this server>
```

If `root` has no key in `/root/.ssh/authorized_keys` (you log in with a password), `yunoo` gets none either, and the script says so instead:

```
yunoo has no SSH key, because root has none in /root/.ssh/authorized_keys.
Add a public key to /home/yunoo/.ssh/authorized_keys, or run passwd yunoo, to connect as yunoo.
```

If you install Tailscale after Yunoo, run `tailscale set --operator=yunoo` as `root`.

If you connect as a regular user with `sudo` instead, run the install command as that user, without `sudo`. Yunoo installs for that user, so the later `yunoo` commands run as you. Run `sudo loginctl enable-linger $USER` once so the service survives logout, and `sudo tailscale set --operator=$USER` for Tailscale.

## 2. Choose how your apps connect

`yunoo up` installs the background service and asks how your apps reach the server:

```
? How will your apps reach this server? ›
❯ Tailscale (recommended): private HTTPS on your tailnet, for the desktop app and the web
  SSH from the desktop app: nothing is opened, the app connects over SSH
  Local network: plain HTTP on your LAN and tailnet, a pairing code is the only lock
```

- **Tailscale** publishes the server at `https://machine.tail1234.ts.net`, reachable only from devices on your tailnet. It works from the desktop app and from a browser, and needs no open port. Install Tailscale on the server first (see step 1), and turn on HTTPS certificates for your tailnet.
- **SSH** opens nothing. The desktop app connects to the server over SSH, the same way your terminal does.
- **Local network** serves plain HTTP on the server's network addresses. Anyone who can reach the port is only stopped by a pairing code. It listens on every address of the server, so do not pick it on a VPS with a public address.

With Tailscale or SSH, Yunoo opens no port. Skip the question with `yunoo up --tailscale`, `yunoo up --ssh` or `yunoo up --lan`, and change your mind later by running `yunoo up` again. `yunoo status` shows the current choice.

## 3. Pair the desktop app

With **Tailscale** or **Local network**, `yunoo up` ends with a QR code, a pairing URL and an app link. In the desktop app, open **Settings → Environments → Add environment** and paste the pairing URL. On a new app with no bot, the welcome screen hides Settings: choose **Connect to a Yunoo server** instead.

```
In the desktop app, open Settings → Environments → Add environment, or choose Connect to a Yunoo server on the welcome screen of a new app, and paste the pairing URL. It works once and expires in 5 minutes. Run `yunoo pair` for a new one.
```

The QR code and link only show in a terminal, and not with `--yes`. Otherwise `yunoo up` prints:

```
Run `yunoo pair` on this server to pair a device.
```

In the very first session, right after the install, the command in that message is shown with its full path (`/home/yunoo/.yunoo/runtime/versions/<version>/yunoo pair`). Once you connect as `yunoo` again, plain `yunoo pair` works. Run it whenever you need a new link. With Tailscale, it gives the same `https://` link as `yunoo up`; with Local network, a link on your server's address.

With **SSH**, there is no link. In the desktop app, open **Settings → Environments → Add environment → SSH**, or choose **Connect to a Yunoo server** on the welcome screen of a new app, and enter `yunoo@<this server>`.

## 4. Set up your agents

Yunoo drives the coding agents installed on the server, so install and sign in to at least one there. `yunoo up` lists which ones it found:

```
Sign in after pairing, from the app: Settings → Providers. Or here: claude auth login.
```

The `Or here` line only names agents that are installed. A new server has none, which is the usual case right after the install, so it says:

```
Sign in after pairing, from the app: Settings → Providers. To sign in here, install an agent first.
```

Open **Settings → Providers** in the app, or connect as `yunoo` and run `claude auth login`. [Install Yunoo](./install.md#providers) has the steps for each agent. Then add a project and start your first thread ([Working with threads](./thread-sidebar.md)).

## 5. Update

Connect as `yunoo` and run:

```bash
yunoo update
```

It asks before it restarts the service, because running agent turns stop. Your threads and settings stay. See [Updating Yunoo](./updating.md#update-the-yunoo-command).

## 6. Uninstall

```bash
yunoo uninstall
```

It removes the background service, the Tailscale route Yunoo made, the `yunoo` command and every downloaded version. It also clears the access choice and the caches in `~/.yunoo`. It keeps your projects, threads and settings in `~/.yunoo/userdata`, and the agent worktrees in `~/.yunoo/worktrees`, which can hold work not yet committed. Delete `~/.yunoo` yourself to remove them too. The `yunoo` user stays on the server.

## Troubleshooting

- **The server does not answer.** Run `yunoo service status` as `yunoo`. It shows whether the service is installed and where its log is.
- **Yunoo stops when you log out.** The service needs lingering. As `root`, run `loginctl enable-linger yunoo`. As a regular user with `sudo`, run `sudo loginctl enable-linger $USER`.
- **`Tailscale is not installed`, or `Tailscale is not connected`.** As `root`, install Tailscale, run `tailscale up` and `tailscale set --operator=yunoo`, then run `yunoo up` again as `yunoo`.
- **Tailscale refuses to publish the server.** On Linux, the `yunoo` user must be Tailscale's operator. As `root`, run `tailscale set --operator=yunoo` (the install script does this when Tailscale is already installed).
- **No HTTPS address.** Turn on MagicDNS and HTTPS certificates for your tailnet in the [Tailscale admin console](https://login.tailscale.com/admin/dns), then run `yunoo up` again. See [Remote access](./remote-access.md#tailscale-https).
- **A version has no archive.** `Yunoo <version> has no release archive for linux-arm64` (from the install script) and `There is no Yunoo <version> for linux-arm64` (from `yunoo update`) mean that version has no archive for this server (`linux-x64` on x64). Install or update to the latest version, or pass a version that exists on the [releases page](https://github.com/yunoostr/yunoo-board/releases).

## Next steps

- [Bots](./bots.md#which-environment-a-bot-lives-on): create a bot on this server, so it keeps working while your computer is off.
- [Remote access](./remote-access.md): every way to reach a server.
- [Background service](./background-service.md): the service, its settings and its logs.
- [Updating Yunoo](./updating.md): keep the server and the apps up to date.
