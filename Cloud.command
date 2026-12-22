#!/bin/bash
# Opens the dashboard of a server that is on, through a private tunnel.
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")"
docker start astra-link >/dev/null || { echo 'Open Docker Desktop, then try again.'; exit 1; }
key=$(./deploy/ssh.sh 'cat Astra/.data/token') || { echo 'Could not reach the server. Use Nightshift.command to wake it.'; exit 1; }
if lsof -nP -iTCP:4318 -sTCP:LISTEN >/dev/null; then
 open "http://127.0.0.1:4318/#$key"
 exit
fi
echo 'Keep this window open while you use the dashboard. It reconnects by itself after the server sleeps.'
trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
(for i in {1..30};do
 if curl -fsS -m 3 -H "Authorization: Bearer $key" http://127.0.0.1:4318/api >/dev/null 2>&1;then exec open "http://127.0.0.1:4318/#$key";fi
 sleep 1
done
echo 'Could not open the dashboard. Close this window and try again.') &
while true;do
 ./deploy/ssh.sh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:4318:127.0.0.1:4318 2>/dev/null || true
 sleep 5
done
