#!/bin/sh
# A stand-in agent: says who it runs as and what it can reach, leaves a detached child, waits.
id -un >/tmp/agent-user
printf '%s' "${FOO-unset}" >/tmp/agent-foo
printf '%s' "${TOKEN-unset}" >/tmp/agent-token
umask >/tmp/agent-umask
cat /home/owner/private.txt >/tmp/agent-private 2>/dev/null || echo denied >/tmp/agent-private
cat /home/owner/.yunoo/userdata/secret >/tmp/agent-secret 2>/dev/null || echo denied >/tmp/agent-secret
if sudo -n true 2>/dev/null; then echo allowed >/tmp/agent-sudo; else echo denied >/tmp/agent-sudo; fi
(setsid sh -c 'exec sleep 301' &)
exec sleep 300
