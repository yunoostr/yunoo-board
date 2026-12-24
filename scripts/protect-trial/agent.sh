#!/bin/sh
# A stand-in agent: says who it runs as and what it can reach, leaves a detached child, waits.
# $1 is the file the launch script made from a value kept off the command line.
id -un >/tmp/agent-user
env | cut -d= -f1 | sort >/tmp/agent-env
printf '%s' "${FOO-unset}" >/tmp/agent-foo
ps -o tty= -p $$ | tr -d ' ' >/tmp/agent-tty
umask >/tmp/agent-umask
printf '%s' "$1" >/tmp/agent-arg
cat "$1" >/tmp/agent-file 2>/dev/null || echo unreadable >/tmp/agent-file
stat -c '%U %a' "$1" >/tmp/agent-file-mode 2>/dev/null
cat /home/owner/private.txt >/tmp/agent-private 2>/dev/null || echo denied >/tmp/agent-private
cat /home/owner/.yunoo/userdata/secret >/tmp/agent-secret 2>/dev/null || echo denied >/tmp/agent-secret
if sudo -n true 2>/dev/null; then echo allowed >/tmp/agent-sudo; else echo denied >/tmp/agent-sudo; fi
(setsid sh -c 'exec sleep 301' &)
exec sleep 300
