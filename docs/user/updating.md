# Updating yunoo

The `yunoo` command and its server never look for a new version on their own: they contact GitHub only when you run `yunoo update` or click **Update server** in the app.

## Update the desktop app

Download the new file from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest) and install it over the old one. Your threads and settings stay.

## Update the `yunoo` command

```bash
yunoo update
```

It looks up the latest stable release, asks before it goes on (running agent turns stop), downloads the archive for your machine and checks its SHA256. Then it points the `yunoo` command and the background service at the new version. A running service restarts; a stopped one stays stopped until `yunoo service restart`. Your threads and settings stay, and clients reconnect on their own.

| Command                                | What it does                                            |
| -------------------------------------- | ------------------------------------------------------- |
| `yunoo update`                         | Move to the latest stable release.                      |
| `yunoo update 0.2.1`                   | Install this exact version.                             |
| `yunoo update 0.2.0 --allow-downgrade` | Go back to an older version.                            |
| `yunoo update --yes`                   | Don't ask. Needed from a script or over `ssh host cmd`. |

It exits with 1 when it fails, and 0 otherwise. When it fails, the `yunoo` command keeps pointing at a version that works:

- `Could not reach GitHub. Nothing changed.`: check the network and run it again.
- `Checksum mismatch for <archive>. Nothing changed.`: the download was altered or cut short. Run it again; report it if it keeps happening.
- `Updated, but the service did not restart.`: the new version is installed. `yunoo service status` says why the service is down.

### Update a server from the app

When a server you connect to is older than the app, its row in **Settings → Environments** says so, next to **Copy command**. If that server runs as a background service (`yunoo service install`) and this device may maintain it (the `environment:maintain` permission, part of a default pairing), the row also has **Update server**. After you confirm, the server runs `yunoo update <app version> --yes` on its own, restarts its service, and the app reconnects. This works even when the connection is blocked because the server is too old. If the update fails, the row says why and the server stays on its version. The server writes the outcome to `~/.yunoo/runtime/last-update.json`.

To download from a mirror of the GitHub release files, set `YUNOO_RELEASE_BASE_URL`, as for the install script. The latest version is still looked up on github.com, so on a machine that reaches only the mirror, run `yunoo update <version>`. If you unpacked an archive by hand, download the new one from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest) and replace the old one.

## Update from source

In your clone of [yunoostr/yunoo-board](https://github.com/yunoostr/yunoo-board):

```bash
git pull
vp i
vp run build
```

Then restart yunoo. With `vp run dev`, the dev server picks up the new code on its own.

Clients and servers can run on different machines and must share a compatible orchestration protocol. When a connection is blocked because the server is older than the client, update yunoo on the server's machine the same way.

## Continue threads after restarts

**Settings → Maintenance → Continue threads after restarts** is enabled by default. After a crash or reboot (once yunoo starts again), supported active threads automatically resume, and threads waiting on subagents or monitors are woken and notified that background work stopped.

- Threads waiting for your approval/answer/secret, or archived, snoozed, or settled, are not auto-resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.

## Update providers

Open **Settings → Providers** and click **Update now** on individual providers or **Update all** across connected environments. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. (Provider update checks in **Settings → Maintenance** must be enabled to fetch model catalog updates.)

## Troubleshooting

- **Version mismatch**: Update whichever side (app or server) the connection notice names.
- **Desktop won't start**: The recovery window shows the failure details. Use **Copy details** for a bug report, then install the previous release, or pull and rebuild from source.
