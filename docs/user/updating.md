# Updating yunoo

The desktop app updates itself. The `yunoo` command and its server never look for a new version on their own: they contact GitHub only when you run `yunoo update` or click **Update server** in the app.

## Update the desktop app

The app asks GitHub for a new version 30 seconds after launch and every 4 hours, and on wake when the last check is older than 4 hours. It downloads the update in the background. When it is ready, a notice says so: click **Restart to update** to install it now, or **Later** to let it install the next time you quit yunoo. If a newer version comes out meanwhile, the ready one stays installable until the newer one is ready. On macOS, if the newer one cannot be handed to the installer, the app keeps the ready one and offers the newer one after the next restart. Your threads and settings stay.

Open **Settings → About → Updates** to see the state of the app, or click **Check for Updates** there (or **Check for Updates…** in the app menu) to ask right away. Turn off **Check for updates automatically** in the same section to stop the periodic checks: the app then asks GitHub only when you click **Check for Updates**. What the request carries is listed in [Data yunoo sends](./telemetry.md#what-still-leaves-your-machine).

If you installed v0.2.0, it cannot update itself: download the next version by hand from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest) once, and it updates itself from then on.

### macOS

The app must be signed (the release builds are) and sit in the **Applications** folder. Opened from the disk image, it says "Move Yunoo to the Applications folder to get updates." and **Settings → About → Updates** shows **Move to Applications**. Click it and the app moves itself and reopens. In another folder you cannot write to, it says "Yunoo cannot update itself here. Move it to the Applications folder." and you move it yourself. If macOS refuses an update, for example because it is not signed like the installed app, the app stays on its version and **Settings → About → Updates** says "macOS refused to install the update.".

### Windows

The installer runs silently when you restart: no wizard, and the app reopens when it is done. Only the changed blocks of the installer are downloaded when the previous one is still on disk. The first install from the website shows SmartScreen ("Windows protected your PC", see [Install](./install.md#windows)) because the installer is not signed. The installer the app downloads for an update carries no Mark of the Web, the tag SmartScreen looks for, so it should not show a SmartScreen prompt. We checked the missing tag on a Windows Server runner in CI, which has no Smart App Control, not yet on a Windows 11 PC.

### Linux

- **AppImage**: the file replaces itself, at the same path, and the app reopens in the new version. This needs you to be able to write to the file and its folder, and the file to sit on the same disk as `~/.cache` (or `$XDG_CACHE_HOME`). Otherwise the app downloads nothing: a notice says "yunoo <version> is available" and "yunoo cannot replace this AppImage where it is. Download the new AppImage and replace this one with it.", with **Download AppImage** and **Later**.
- **`.deb`**: apt owns the files, so the app downloads nothing. A notice says "yunoo <version> is available" with **Download .deb**, **Copy command** and **Later**. Download the package, then run `sudo apt install ./yunoo-<version>-amd64.deb`.
- **An app extracted by hand** (`--appimage-extract`) or any other install says "Updates are not available for this install. Download Yunoo from GitHub." in **Settings → About → Updates**.

## Update the `yunoo` command

```bash
yunoo update
```

The `yunoo` command that the desktop app installs updates with the app, so run `yunoo update` only for a command you installed with `install.sh` or `install.ps1`. From the app's command, `yunoo update` tells you to update the app instead.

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

- **Version mismatch**: A notice says which side is behind. If the app is behind, update the app as above. If the server is behind, run `yunoo update` on its machine, or click **Update server** in **Settings → Environments** when the row offers it ([details above](#update-a-server-from-the-app)).
- **Settings → About → Updates says the build has no update feed, or needs a signed build**: this is a build from source or an unofficial one. Download the app from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest).
- **Desktop won't start**: The recovery window shows the failure details. Use **Copy details** for a bug report, then install the previous release, or pull and rebuild from source.
