# VPS simulator

A Docker container that behaves like a fresh VPS: Ubuntu 24.04 (or Debian 12) with systemd as PID 1, `root` as the only account, key-only sshd, and neither Node nor git. Use it to test `scripts/install.sh` and anything that expects a new Linux server.

```sh
scripts/vps-sim/vps.sh up                          # start (Ubuntu 24.04, ssh -p 2222 root@localhost)
scripts/vps-sim/vps.sh up --base debian            # Debian 12 as yunoo-vps-debian on port 2223
scripts/vps-sim/vps.sh up --platform linux/amd64   # force x64 through emulation (slow, for spot checks)
scripts/vps-sim/vps.sh ssh [user]                  # open a session, root by default
scripts/vps-sim/vps.sh restart                     # docker restart, like rebooting the VPS
scripts/vps-sim/vps.sh reset                       # remove the container and start from a fresh disk
scripts/vps-sim/vps.sh down                        # stop and remove the container
```

`up` installs `~/.ssh/id_ed25519.pub` (or the file in `VPS_SSH_KEY`) for `root`, publishes only port 22 on `127.0.0.1`, waits for sshd, and prints the `~/.ssh/config` block to add the server over SSH from the desktop app. The other commands take the same `--base` option when the container is not the Ubuntu one.

The image runs on the native architecture (arm64 on Apple Silicon). `--platform linux/amd64` on Docker Desktop for Apple Silicon uses Rosetta, which runs the Debian 12 image but not the Ubuntu 24.04 one: systemd 255 cannot start any service there and `up` times out. Use `--base debian` for x64 checks on a Mac, or switch Docker Desktop to QEMU emulation. It works with Docker Desktop and OrbStack on macOS and Docker Engine on Linux, including the `ubuntu-24.04` and `ubuntu-24.04-arm` runners.

SSH host keys are generated on first boot, so `reset` gives the server a new identity. Run `ssh-keygen -R "[localhost]:2222"` if your own `ssh` complains; `vps.sh ssh` ignores host keys.

## What is not simulated

There is no public IPv4 and no provider firewall: the container sits on a private Docker network, reachable only through `127.0.0.1`. The container is privileged (systemd needs it), so `/dev/net/tun` is there and Tailscale can run in kernel mode.
