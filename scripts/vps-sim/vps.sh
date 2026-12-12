#!/usr/bin/env bash
set -euo pipefail

dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

die() {
  echo "vps.sh: $*" >&2
  exit 1
}

usage() {
  cat <<USAGE
Usage: vps.sh <command> [--base debian] [--platform linux/amd64]

  up [options]      build the image, start the container, wait for sshd
  ssh [user]        open a session (root by default)
  restart           docker restart, like rebooting the VPS
  reset             remove the container and start again from a fresh disk
  down              stop and remove the container

VPS_SSH_KEY sets the public key to install (default ~/.ssh/id_ed25519.pub).
USAGE
}

cmd=${1:-}
[[ -n $cmd ]] || { usage >&2; exit 1; }
shift

base=ubuntu
platform=
user=root
while (($#)); do
  case $1 in
    --base) base=${2:?--base needs a value}; shift 2 ;;
    --platform) platform=${2:?--platform needs a value}; shift 2 ;;
    -*) die "unknown option $1" ;;
    *) user=$1; shift ;;
  esac
done

case $base in
  ubuntu) base_image=ubuntu:24.04 name=yunoo-vps port=2222 ;;
  debian) base_image=debian:12 name=yunoo-vps-debian port=2223 ;;
  *) die "unknown base $base (ubuntu or debian)" ;;
esac

image=yunoo-vps-sim:$base${platform:+-${platform##*/}}
platform_args=()
[[ -z $platform ]] || platform_args=(--platform "$platform")

pub_key=${VPS_SSH_KEY:-$HOME/.ssh/id_ed25519.pub}
ssh_opts=(-p "$port" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR)
[[ -f ${pub_key%.pub} ]] && ssh_opts+=(-i "${pub_key%.pub}")

wait_for_ssh() {
  local i
  for i in $(seq 90); do
    if ssh "${ssh_opts[@]}" -o BatchMode=yes -o ConnectTimeout=2 root@127.0.0.1 true 2>/dev/null; then
      return
    fi
    sleep 1
  done
  die "sshd did not answer in 90s (docker logs $name)"
}

up() {
  [[ -f $pub_key ]] || die "no public key at $pub_key (set VPS_SSH_KEY)"
  docker build ${platform_args[@]+"${platform_args[@]}"} --build-arg "BASE=$base_image" -t "$image" "$dir"

  if docker inspect "$name" >/dev/null 2>&1; then
    [[ $(docker inspect -f '{{.Config.Image}}' "$name") == "$image" ]] \
      || die "$name already exists with another image; run vps.sh down first"
    docker start "$name" >/dev/null
  else
    docker run -d --name "$name" --hostname yunoo-vps ${platform_args[@]+"${platform_args[@]}"} \
      --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
      --tmpfs /run --tmpfs /run/lock \
      -p "127.0.0.1:$port:22" "$image" >/dev/null
  fi

  docker exec -i "$name" sh -c 'umask 077 && mkdir -p /root/.ssh && cat > /root/.ssh/authorized_keys' <"$pub_key"
  wait_for_ssh

  cat <<OUT

$name is up.

  ssh -p $port root@localhost

To add it over SSH from the desktop app, put this in ~/.ssh/config:

  Host $name
    HostName localhost
    Port $port
    User yunoo
OUT
}

down() {
  if docker inspect "$name" >/dev/null 2>&1; then
    docker stop -t 10 "$name" >/dev/null
    docker rm "$name" >/dev/null
  fi
}

case $cmd in
  up) up ;;
  ssh) exec ssh "${ssh_opts[@]}" "$user@127.0.0.1" ;;
  restart) docker restart "$name" >/dev/null && wait_for_ssh ;;
  reset) down && up ;;
  down) down ;;
  *) usage >&2; exit 1 ;;
esac
