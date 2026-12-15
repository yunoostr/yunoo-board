# Install yunoo on a VPS

Run yunoo on a rented server so your bots keep working while your computer is off. This page goes from a fresh server to your first thread.

## Before you start

- **A server** running Ubuntu 24.04 or Debian 12, on x64 or arm64. 4 GB of RAM is recommended.
- **A public IPv4 address.** The install downloads from GitHub, which does not answer over IPv6 alone.
- **SSH access** to the server, as `root` or as a user that can use `sudo`.
- **A [Tailscale](https://tailscale.com) account** (the free plan is enough) is recommended. It is the safest way to reach the server from your apps.

## 1. Install

Connect to the server and run:

```bash
curl -fsSL https://code.yunoo.dev/install.sh | sh
```

yunoo does not run as `root`. When you are connected as `root`, the script asks:

```
Create a user named yunoo and install yunoo there? [Y/n]
```

Answer `Y`. It creates the user `yunoo`, copies your SSH keys from `root` to it, turns on lingering so yunoo keeps running after you log out, and installs yunoo as that user. When it is done it says:

```
Next time, connect as yunoo: ssh yunoo@<this server>
```

If you connect as a regular user, run the same command without `sudo`. Without a terminal, set `YUNOO_CREATE_USER=1` to skip the question.

The script then asks:

```
Set up yunoo on this server now? It installs the background service and pairs your apps. [Y/n]
```

Answer `Y` to go straight to step 2. If you answer `n`, connect as `yunoo` and run `yunoo up` when you are ready.

## 2. Choose how your apps connect

`yunoo up` installs the background service and asks how your apps reach the server:

```
? How will your apps reach this server? ›
❯ Tailscale (recommended): private HTTPS on your tailnet, for the desktop app and the web
  SSH from the desktop app: nothing is opened, the app connects over SSH
  Local network: plain HTTP on your LAN and tailnet, a pairing code is the only lock
```

- **Tailscale** publishes the server at `https://machine.tail1234.ts.net`, reachable only from devices on your tailnet. It works from the desktop app and from a browser, and needs no open port. Install Tailscale on the server first (`curl -fsSL https://tailscale.com/install.sh | sh`, then `sudo tailscale up`), and turn on HTTPS certificates for your tailnet.
- **SSH** opens nothing. The desktop app connects to the server over SSH, the same way your terminal does.
- **Local network** serves plain HTTP on the server's network addresses. Anyone who can reach the port is only stopped by a pairing code. It listens on every address of the server, so do not pick it on a VPS with a public address.

With Tailscale or SSH, nothing on the server is exposed to the internet. Skip the question with `yunoo up --tailscale`, `yunoo up --ssh` or `yunoo up --lan`, and change your mind later by running `yunoo up` again. `yunoo status` shows the current choice.

## 3. Pair the desktop app

With **Tailscale** (and with **Local network**), `yunoo up` ends with a QR code, a pairing URL and an app link. In the desktop app, open **Settings → Environments → Add environment** and paste the pairing URL:

```
In the desktop app, open Settings → Environments → Add environment and paste the pairing URL. It works once and expires in 5 minutes. Run `yunoo pair` for a new one.
```

Run `yunoo pair` on the server for a new link whenever you need one.

With **SSH**, there is no link. In the desktop app, open **Settings → Environments → Add environment → SSH** and enter `yunoo@<this server>`.

## 4. Set up your agents

yunoo drives the coding agents installed on the server, so install and sign in to at least one there. `yunoo up` lists which ones it found:

```
Sign in after pairing, from the app: Settings → Providers. Or here: claude auth login, codex login.
```

Open **Settings → Providers** in the app, or connect as `yunoo` and run `claude auth login`. [Install yunoo](./install.md#providers) has the steps for each agent. Then add a project and start your first thread ([Working with threads](./thread-sidebar.md)).

## 5. Update

Connect as `yunoo` and run:

```bash
yunoo update
```

It asks before it restarts the service, because running agent turns stop. Your threads and settings stay. See [Updating yunoo](./updating.md#update-the-yunoo-command).

## 6. Uninstall

```bash
yunoo uninstall
```

It removes the background service, the Tailscale route yunoo made, the `yunoo` command and every downloaded version. It keeps your projects, threads and settings in `~/.yunoo/userdata`; delete that folder yourself to remove them too. The `yunoo` user stays on the server.

## Troubleshooting

- **The server does not answer.** Run `yunoo service status` as `yunoo`. It shows whether the service is installed and where its log is.
- **yunoo stops when you log out.** The service needs lingering. As `root`, run `loginctl enable-linger yunoo`.
- **`Tailscale is not installed`, or `Tailscale is not connected`.** Install Tailscale and run `sudo tailscale up`, then run `yunoo up` again.
- **Tailscale refuses to publish the server.** On Linux, the `yunoo` user must be Tailscale's operator. As `root`, run `tailscale set --operator=yunoo`.
- **No HTTPS address.** Turn on MagicDNS and HTTPS certificates for your tailnet in the [Tailscale admin console](https://login.tailscale.com/admin/dns), then run `yunoo up` again. See [Remote access](./remote-access.md#tailscale-https).
- **`There is no yunoo <version> for linux-arm64`** (or `linux-x64`). That version has no archive for this server. Run `yunoo update` for the latest version, or pass a version that exists on the [releases page](https://github.com/yunoostr/yunoo-board/releases).

## Next steps

- [Remote access](./remote-access.md): every way to reach a server.
- [Background service](./background-service.md): the service, its settings and its logs.
- [Updating yunoo](./updating.md): keep the server and the apps up to date.
