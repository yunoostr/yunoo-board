# Running Yunoo in the background

Run Yunoo as a background user service on Linux, macOS, or Windows so your host stays reachable without keeping a terminal open.

![The system service manager starts the Yunoo server, which reads service.env, drives the coding agents and serves this computer; other devices reach it over a LAN or Tailscale only after yunoo up --lan](./images/background-service.svg)

## Manage the service

Install the `yunoo` CLI first ([Command line](./install.md#command-line)), then run these commands on the host machine:

| Task                                    | Command                                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------------------- |
| Set up access from other devices        | `yunoo up`                                                                                |
| Check how other devices reach it        | `yunoo status`                                                                            |
| Install and start (or repair)           | `yunoo service install`                                                                   |
| Check status and log path               | `yunoo service status`                                                                    |
| Restart                                 | `yunoo service restart`                                                                   |
| Stop and remove from startup            | `yunoo service uninstall`                                                                 |
| Remove service, launcher, and downloads | `yunoo uninstall` (keeps `~/.yunoo/userdata`, `worktrees` and your `service.env` entries) |

- Pairing codes are never written to logs; run `yunoo pair` or `yunoo up` on the host to connect a device.

## Local network access

New services bind to localhost only. `yunoo up` asks how your apps reach the server; each flag below skips that question:

- `yunoo up --tailscale` (recommended): sets `YUNOO_TAILSCALE_SERVE=true` and `YUNOO_LAN=false` in `service.env` and publishes the server at `https://<machine>.<tailnet>.ts.net` with Tailscale Serve. Tailscale must be installed and connected, with HTTPS certificates on in the tailnet, and on Linux your user must be its operator (`sudo tailscale set --operator=$USER`). Yunoo checks all of this, and that the HTTPS port is free, before it changes anything. To publish on another port than 443, set `YUNOO_TAILSCALE_SERVE_PORT` in `service.env` first.
- `yunoo up --ssh` (or `--no-lan`): opens nothing. Add the server in the desktop app under **Settings → Environments → Add environment → SSH**.
- `yunoo up --lan`: sets `YUNOO_LAN=true` and `YUNOO_TAILSCALE_SERVE=false`, to listen on LAN and Tailscale addresses for direct connections from the desktop app or a browser. Anyone on that network can reach the port (gated by pairing). Tailscale Serve is turned off.
- `yunoo up --yes` with no flag keeps the current access. On a machine with no service yet, that is SSH, and the service is installed.

Leaving Tailscale, or `yunoo uninstall`, removes the Tailscale Serve route Yunoo made, never another program's. `yunoo status` shows the current access. `YUNOO_HOST` overrides `YUNOO_LAN`.

## Configure the service environment

Add `KEY=VALUE` entries to `service.env` in your Yunoo home directory (`~/.yunoo/service.env` by default). Values are literal (quote spaces or `#`; no shell expansion) and survive installs and updates.

```dotenv
YUNOO_PORT=3773
YUNOO_HOST=127.0.0.1
```

- `PATH`, `YUNOO_HOME`, `YUNOO_BOOT_SERVICE_UNIT`, and `YUNOO_SERVICE_LAUNCHER_CONTEXT` cannot be overridden here.
- Run `yunoo service restart` after editing (and `chmod 600 ~/.yunoo/service.env` if it holds secrets).

## Platform support

- **Linux**: Requires systemd user services with lingering enabled so Yunoo starts at boot and survives logout.
- **macOS**: Starts at login, stops at logout. Keep the Mac logged in and awake for unattended access. If agents can't read Desktop/Documents/Downloads, grant Full Disk Access to the `yunoo` path in `~/Library/LaunchAgents/dev.yunoo.app.service.plist`.
- **Windows**: Runs windowless via Task Scheduler (`yunoo-<domain>-<user>`) while signed in and auto-restarts on exit. Lock the screen instead of signing out for unattended access.

## Keep the server responsive under memory pressure (Linux)

On Linux, agents run at lower priority than the server, but heavy memory use can still trigger the OOM killer. Run as your normal user:

```sh
yunoo service protect
```

It previews system changes, asks for confirmation and `sudo`, and optionally protects Tailscale and SSH too. Run `yunoo service restart` for OOM-killer protection to take effect, or `yunoo service protect --undo` to remove it.

When the host is in trouble, the sidebar says so: **Low on memory** (this can happen before memory runs out), **Almost out of disk space** (where Yunoo keeps its data and worktrees), **Machine overloaded** (work waiting for a CPU or for the disk), or **cannot save** (for a minute, nothing could be written to Yunoo's database: free up disk space, or check that Yunoo can write to its data folder; runs wait and then go on by themselves). A machine that is merely busy shows nothing, and with several machines in trouble one notice covers them all. On Linux the warning names the agents using the most memory or CPU, and you can force stop one to free the machine for the rest. Their threads also show a warning icon in the thread list.

You can hide the notice until the problem clears, for an hour, or until tomorrow. Hiding lasts only on that device, and a different problem always shows. A notice hidden until the problem clears shows again if the problem comes back, or if no device was connected to that machine for a while. The thread warning icons stay. A machine running an older Yunoo can't tell when a problem clears, so it only offers the timed choices.

## Troubleshooting

Run `yunoo service status` on the host to see the log path and health checks:

| Status                                 | Fix                                                                                                                                           |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `linger-disabled`                      | Run `sudo loginctl enable-linger "$(id -un)"` (or `ssh -t your-server '...'`), then retry setup as your normal user. Never run Yunoo as root. |
| `linger-unavailable`                   | Check `loginctl show-user "$(id -un)" --property=Linger` and verify `systemd-logind`.                                                         |
| `user-manager-unavailable`             | Run `systemctl --user status` in a login session to verify systemd user support.                                                              |
| `service-disabled` / `service-stopped` | Check the log and `systemctl --user status yunoo.service`, then run `yunoo service install`.                                                  |
| `restart-pending`                      | Run `yunoo service restart` to switch to the newly installed version.                                                                         |

## Reclaim database space

Yunoo automatically prunes old internal history while keeping conversations. Older databases that still hold freed space show a **Reclaim** button in **Settings → Maintenance** when at least 1 GiB is reclaimable (pauses the server/agents during repair).

For manually started servers (or CLI use), stop any hand-started server or desktop app and run:

```sh
yunoo doctor          # Interactive repair (auto-stops/restarts a background service)
yunoo doctor --dry-run
yunoo doctor --fix    # Non-interactive recommended repairs
```

- Needs free disk space of ~2× active data size (in `TMPDIR`/`/var/tmp` and beside the database). Large databases can take over an hour.
