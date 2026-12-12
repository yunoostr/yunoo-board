# Updating yunoo

yunoo never checks for a new version of itself, so you update it yourself.

## Update the desktop app

Download the new file from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest) and install it over the old one. Your threads and settings stay.

## Update the `yunoo` command

If you installed the command with the install script, run it again: it follows the latest stable release. If you unpacked an archive, download the new one from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest) and replace the old one.

## Update from source

In your clone of [yunoostr/yunoo-board](https://github.com/yunoostr/yunoo-board):

```bash
git pull
vp i
vp run build
```

If your background service was installed by an older `t3` command, run `yunoo service install` once so it runs the `yunoo` executable. The old `t3` launcher keeps working, follows later service updates, and `yunoo uninstall` removes it. Then restart yunoo. With `vp run dev`, the dev server picks up the new code on its own. `yunoo update` prints these steps.

Clients and servers can run on different machines and must share a compatible orchestration protocol. When a connection is blocked because the server is older than the client, update yunoo on the server's machine the same way.

## Continue threads after restarts

**Settings → Maintenance → Continue threads after restarts** is enabled by default. After a crash or reboot (once yunoo starts again), supported active threads automatically resume, and threads waiting on subagents or monitors are woken and notified that background work stopped.

- Threads waiting for your approval/answer/secret, or archived, snoozed, or settled, are not auto-resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.
- Coming from V1? Read [Threads from older yunoo versions](./thread-migration.md).

## Update providers

Open **Settings → Providers** and click **Update now** on individual providers or **Update all** across connected environments. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. (Provider update checks in **Settings → Maintenance** must be enabled to fetch model catalog updates.)

## Troubleshooting

- **Version mismatch**: Update whichever side (app or server) the connection notice names.
- **Desktop won't start**: The recovery window shows the failure details. Use **Copy details** for a bug report, then install the previous release, or pull and rebuild from source.
