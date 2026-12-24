#!/bin/sh
# Runs the protection trial in two throwaway Debian containers, without and with systemd.
# Needs Docker. Exits non-zero when a check fails.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"; [ -n "${cid:-}" ] && docker rm -f "$cid" >/dev/null 2>&1; true' EXIT
node "$repo/apps/server/scripts/protect-scripts.ts" "$work"
cp "$here/trial.sh" "$here/agent.sh" "$work/"
docker build -q -t yunoo-protect-trial "$here" >/dev/null
out="$work/out"
docker run --rm -v "$work:/work:ro" yunoo-protect-trial sh /work/trial.sh plain | tee "$out"
cid=$(docker run -d --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
  --tmpfs /run --tmpfs /run/lock -v "$work:/work:ro" yunoo-protect-trial /lib/systemd/systemd)
for _ in $(seq 1 30); do
  state=$(docker exec "$cid" systemctl is-system-running 2>/dev/null || true)
  case "$state" in running | degraded) break ;; esac
  sleep 1
done
docker exec "$cid" sh /work/trial.sh systemd | tee -a "$out"
! grep -q '^FAIL' "$out" && [ "$(grep -c '^DONE' "$out")" -eq 2 ]
